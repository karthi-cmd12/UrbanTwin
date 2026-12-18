import hashlib
import io
import json
from collections import Counter
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from shapely import from_wkb, to_wkb
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from sqlalchemy.dialects import postgresql

from app.geospatial.boundary import BoundaryValidationError, ValidatedBoundary, validate_boundary
from app.geospatial.cli import download_resumable
from app.geospatial.database import ImportWriter, begin_job, finish_job
from app.geospatial.pipeline import (
    FeatureRecord,
    OSMStream,
    classify,
    clip_geometry,
    extract_pbf,
    parse_height,
)


def _files(tmp_path, *, license_name="CC BY 4.0", authority=True, mismatch="close", valid=True):
    geometry = Polygon([(80, 13), (81, 13), (81, 14), (80, 13)])
    if not valid:
        geometry = Polygon([(80, 13), (81, 14), (80, 14), (81, 13), (80, 13)])
    boundary = tmp_path / "boundary.geojson"
    boundary.write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {}, "geometry": geometry.__geo_interface__}
    ]}), encoding="utf-8")
    manifest = tmp_path / "manifest.json"
    manifest.write_text(json.dumps({
        "source_name": "Greater Chennai Corporation Region Boundary",
        "source_url": "https://example.test/gcc-boundary", "retrieved_at": "2026-12-17T00:00:00Z",
        "source_crs": "EPSG:32644", "crs": "EPSG:4326", "license_name": license_name,
        "transformation": "EPSG:32644 to EPSG:4326 using GCC GIS service coordinates",
        "license_url": "https://example.test/license" if license_name else None,
        "attribution": "Boundary source attribution",
        "validation_status": "valid", "authority_verified": authority,
        "coverage": "complete_gcc",
        "reference_comparison": {"status": mismatch},
    }), encoding="utf-8")
    return boundary, manifest


def test_boundary_requires_verified_official_source_and_valid_provenance(tmp_path):
    boundary_path, manifest_path = _files(tmp_path)
    boundary = validate_boundary(boundary_path, manifest_path)
    assert boundary.geometry.is_valid
    assert boundary.manifest["source_crs"] == "EPSG:32644"


@pytest.mark.parametrize(("kwargs", "message"), [
    ({"license_name": None}, "license is not documented"),
    ({"authority": False}, "authority has not been verified"),
    ({"mismatch": "mismatch"}, "Boundary mismatch"),
    ({"valid": False}, "geometry is invalid"),
])
def test_boundary_blocks_missing_license_mismatch_and_invalid_geometry(tmp_path, kwargs, message):
    boundary_path, manifest_path = _files(tmp_path, **kwargs)
    with pytest.raises(BoundaryValidationError, match=message):
        validate_boundary(boundary_path, manifest_path)


def test_feature_clipping_preserves_source_and_clips_display_geometry():
    source = LineString([(0, 0), (2, 0)])
    original, clipped = clip_geometry(source, box(0.5, -1, 1.5, 1))
    assert original.equals(source)
    assert clipped.equals(LineString([(0.5, 0), (1.5, 0)]))


def test_feature_clipping_handles_multipolygons_and_invalid_geometry():
    multi = MultiPolygon([box(0, 0, 1, 1), box(2, 0, 3, 1)])
    _, clipped = clip_geometry(multi, box(-1, -1, 4, 2))
    assert clipped.geom_type == "MultiPolygon"
    bowtie = Polygon([(0, 0), (2, 2), (0, 2), (2, 0), (0, 0)])
    result = clip_geometry(bowtie, box(-1, -1, 3, 3))
    assert result is not None and result[1].is_valid


def test_osm_categories_and_height_provenance_do_not_claim_estimates_as_sourced():
    assert classify({"water": "lake"}, "MultiPolygon") == "water_body"
    assert classify({"waterway": "river"}, "LineString") == "waterway"
    assert classify({"landuse": "forest"}, "Polygon") == "green_space"
    assert parse_height({"height": "15 m"}) == (15.0, "15 m", None, None, None, None)
    sourced, raw, estimated, method, uncertainty, confidence = parse_height({"building:levels": "4"})
    assert sourced is None and raw is None
    assert estimated == 12 and "estimate" in method
    assert uncertainty == 3 and confidence == 0.5


def test_batch_writer_is_city_scoped_and_uses_osm_identity_upsert():
    class Session:
        statement = None

        def execute(self, statement):
            self.statement = statement

        def commit(self):
            pass

    session = Session()
    city = SimpleNamespace(id=uuid4())
    job = SimpleNamespace(id=uuid4(), source_dataset="geofabrik-test", records_read=0, records_imported=0)
    writer = ImportWriter(session, city, job)
    point = Point(80.2, 13.0)
    writer.write_batch([
        FeatureRecord("public_facility", "node", 77, "3", {"amenity": "school"}, {},
                      to_wkb(point), to_wkb(point)),
    ])
    sql = str(session.statement.compile(dialect=postgresql.dialect()))
    assert "ON CONFLICT ON CONSTRAINT uq_geo_features_city_osm_element DO UPDATE" in sql
    assert job.records_read == job.records_imported == 1
    assert session.statement.compile(dialect=postgresql.dialect()).params["city_id_m0"] == city.id


def test_import_job_failure_is_recorded_without_hiding_errors():
    class Session:
        committed = False

        def commit(self):
            self.committed = True

    job = SimpleNamespace(records_imported=2, status="running", validation_status="valid",
                          validation_errors=[], category_counts={}, records_rejected=0, finished_at=None)
    session = Session()
    errors = [{"code": "GeometryError", "message": "invalid polygon"}]
    finish_job(session, job, success=False, errors=errors, category_counts={"building": 2}, rejected=1)
    assert job.status == "partial"
    assert job.records_rejected == 1
    assert job.category_counts == {"building": 2}
    assert job.validation_errors == errors
    assert session.committed


def test_import_batch_model_keeps_original_and_clipped_wkb_separately():
    original, clipped = LineString([(0, 0), (2, 0)]), LineString([(0.5, 0), (1.5, 0)])
    record = FeatureRecord("road", "way", 9, "1", {"highway": "residential"}, {"node_refs": [1, 2]},
                           to_wkb(original), to_wkb(clipped))
    assert record.source_wkb != record.clipped_wkb


def test_resumable_download_appends_range_and_verifies_checksum(tmp_path, monkeypatch):
    destination = tmp_path / "regional.osm.pbf"
    destination.write_bytes(b"osm-")
    payload = b"data"

    class Response(io.BytesIO):
        status = 206

    monkeypatch.setattr("app.geospatial.cli.urlopen", lambda *_args, **_kwargs: Response(payload))
    expected = hashlib.sha256(b"osm-data").hexdigest()
    assert download_resumable("https://example.test/extract.pbf", destination, expected, "sha256") == expected
    assert destination.read_bytes() == b"osm-data"


def test_failed_job_retry_reuses_explicit_city_and_resets_attempt_counts():
    city = SimpleNamespace(id=uuid4(), slug="target-city")
    job = SimpleNamespace(
        source_version="checksum", status="failed", started_at=None, finished_at="old",
        validation_status="partial", validation_errors=[{"error": "old"}], records_read=7,
        records_imported=4, records_rejected=3, category_counts={"road": 4},
    )

    class Session:
        def __init__(self):
            self.calls = 0

        def scalar(self, _statement):
            self.calls += 1
            return city if self.calls == 1 else job

        def commit(self):
            pass

        def refresh(self, _item):
            pass

    returned_city, returned_job = begin_job(Session(), "target-city", "snapshot", "source-url", "checksum")
    assert returned_city is city and returned_job is job
    assert job.status == "running" and job.finished_at is None
    assert job.records_read == job.records_imported == job.records_rejected == 0
    assert job.category_counts == {} and job.validation_errors == []


def test_dry_run_streams_without_opening_database(tmp_path, monkeypatch, capsys):
    from app.geospatial import cli

    boundary_path, manifest_path = _files(tmp_path)
    pbf = tmp_path / "extract.osm.pbf"
    pbf.write_bytes(b"fixture")

    class Stream:
        def __init__(self, *_args, **_kwargs):
            self.errors = Counter()
            self.error_samples = []

        def process(self, _path):
            return Counter({"road": 12, "building": 8})

    monkeypatch.setattr(cli, "extract_pbf", lambda *_args: pbf)
    monkeypatch.setattr(cli, "OSMStream", Stream)
    monkeypatch.setattr(cli, "SessionLocal", lambda: pytest.fail("dry-run must not connect to PostGIS"))
    args = SimpleNamespace(
        boundary=boundary_path, manifest=manifest_path, pbf=pbf, category="all",
        city_slug="target-city", batch_size=200, dry_run=True, dataset=None,
        source_url="https://example.test/source",
    )
    assert cli.command_import(args) == 0
    output = json.loads(capsys.readouterr().out)
    assert output["counts_by_category"] == {"road": 12, "building": 8}
    assert output["database_writes"] == 0


def test_full_import_checks_database_revision_before_pbf_extraction(tmp_path, monkeypatch):
    from app.geospatial import cli

    boundary_path, manifest_path = _files(tmp_path)
    pbf = tmp_path / "large-region.osm.pbf"
    pbf.write_bytes(b"fixture")

    class Session:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            pass

        def execute(self, _statement):
            raise OSError("database unavailable")

    monkeypatch.setattr(cli, "SessionLocal", Session)
    monkeypatch.setattr(cli, "extract_pbf", lambda *_args: pytest.fail("must not process PBF before DB preflight"))
    args = SimpleNamespace(boundary=boundary_path, manifest=manifest_path, pbf=pbf, dry_run=False)
    with pytest.raises(RuntimeError, match="Could not verify Alembic state"):
        cli.command_import(args)


@pytest.mark.parametrize("revision", ["0005_import_category_counts", "0006_city_administrative_region", "0007_city_capability_config"])
def test_import_schema_gate_accepts_required_revision_and_descendants(revision):
    from app.geospatial.cli import require_import_schema

    class Result:
        def scalar_one_or_none(self):
            return revision

    class Session:
        def execute(self, _statement):
            return Result()

    require_import_schema(Session())


@pytest.mark.parametrize("revision", [None, "0004_geographic_source_geometry", "unknown_revision"])
def test_import_schema_gate_rejects_missing_or_pre_import_revision(revision):
    from app.geospatial.cli import require_import_schema

    class Result:
        def scalar_one_or_none(self):
            return revision

    class Session:
        def execute(self, _statement):
            return Result()

    with pytest.raises(RuntimeError, match="require revision 0005"):
        require_import_schema(Session())


def test_streaming_osm_parser_handles_roads_areas_multipolygons_and_nodes(tmp_path):
    pytest.importorskip("osmium")
    from shapely.geometry import box

    xml = tmp_path / "fixture.osm"
    xml.write_text('''<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6" generator="test">
 <node id="1" lat="13.000" lon="80.000" version="1" />
 <node id="2" lat="13.000" lon="80.010" version="1" />
 <node id="3" lat="13.010" lon="80.010" version="1" />
 <node id="4" lat="13.010" lon="80.000" version="1" />
 <node id="5" lat="13.004" lon="80.004" version="1"><tag k="amenity" v="school" /></node>
 <node id="6" lat="13.001" lon="80.001" version="1" />
 <node id="7" lat="13.001" lon="80.003" version="1" />
 <node id="8" lat="13.003" lon="80.003" version="1" />
 <node id="9" lat="13.003" lon="80.001" version="1" />
 <node id="10" lat="13.0015" lon="80.0015" version="1" />
 <node id="11" lat="13.0015" lon="80.0025" version="1" />
 <node id="12" lat="13.0025" lon="80.0025" version="1" />
 <node id="13" lat="13.0025" lon="80.0015" version="1" />
 <node id="14" lat="13.005" lon="80.005" version="1" />
 <node id="15" lat="13.005" lon="80.006" version="1" />
 <node id="16" lat="13.006" lon="80.006" version="1" />
 <node id="17" lat="13.006" lon="80.005" version="1" />
 <way id="20" version="3"><nd ref="1"/><nd ref="2"/><tag k="highway" v="residential"/><tag k="name" v="Fixture Road"/></way>
 <way id="30" version="2"><nd ref="3"/><nd ref="4"/><nd ref="1"/><nd ref="3"/><tag k="building" v="yes"/><tag k="building:levels" v="4"/></way>
 <way id="40" version="1"><nd ref="6"/><nd ref="7"/><nd ref="8"/><nd ref="9"/><nd ref="6"/></way>
 <way id="41" version="1"><nd ref="10"/><nd ref="11"/><nd ref="12"/><nd ref="13"/><nd ref="10"/></way>
 <relation id="50" version="5"><member type="way" ref="40" role="outer"/><member type="way" ref="41" role="inner"/><tag k="type" v="multipolygon"/><tag k="building" v="apartments"/><tag k="height" v="18 m"/></relation>
 <way id="60" version="1"><nd ref="14"/><nd ref="15"/><nd ref="16"/><nd ref="17"/><nd ref="14"/><tag k="natural" v="water"/><tag k="water" v="lake"/></way>
 <way id="70" version="1"><nd ref="6"/><nd ref="7"/><nd ref="8"/><nd ref="9"/><nd ref="6"/><tag k="leisure" v="park"/></way>
</osm>''', encoding="utf-8")

    boundary = ValidatedBoundary(
        geometry=box(79.99, 12.99, 80.02, 13.02), manifest={"source_name": "GCC fixture"}
    )
    batches = []
    stream = OSMStream(boundary, lambda batch: batches.append(list(batch)), batch_size=2)
    counts = stream.process(xml)
    records = [record for batch in batches for record in batch]
    assert counts == Counter({"road": 1, "building": 2, "water_body": 1, "green_space": 1, "public_facility": 1})
    assert len(batches) == 3
    assert stream.errors == Counter()
    road = next(record for record in records if record.feature_type == "road")
    assert road.attributes["node_refs"] == [1, 2]
    sourced_building = next(record for record in records if record.feature_type == "building" and record.element_id == 50)
    estimated_building = next(record for record in records if record.feature_type == "building" and record.element_id == 30)
    assert sourced_building.element_type == "relation"
    assert sourced_building.source_height_m == 18 and sourced_building.estimated_height_m is None
    polygon = from_wkb(sourced_building.source_wkb)
    assert polygon.geom_type == "MultiPolygon" and len(polygon.geoms[0].interiors) == 1
    assert estimated_building.source_height_m is None and estimated_building.estimated_height_m == 12

    road_only = OSMStream(boundary, lambda _batch: None, batch_size=100, categories={"road"})
    assert road_only.process(xml) == Counter({"road": 1})


def test_pbf_extract_uses_smart_polygon_strategy_and_completed_cache(tmp_path, monkeypatch):
    source, boundary, output = tmp_path / "regional.pbf", tmp_path / "gcc.geojson", tmp_path / "city.pbf"
    source.write_bytes(b"regional")
    boundary.write_text("{}", encoding="utf-8")
    calls = []
    monkeypatch.setattr("app.geospatial.pipeline.shutil.which", lambda _name: "osmium")

    def run(command, check):
        calls.append(command)
        Path(command[command.index("--output") + 1]).write_bytes(b"city-pbf")
        assert check

    monkeypatch.setattr("app.geospatial.pipeline.subprocess.run", run)
    assert extract_pbf(source, boundary, output) == output
    assert output.read_bytes() == b"city-pbf"
    assert "smart" in calls[0] and str(boundary) in calls[0]
    extract_pbf(source, boundary, output)
    assert len(calls) == 1
