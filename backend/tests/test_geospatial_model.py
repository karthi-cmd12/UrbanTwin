from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from pydantic import ValidationError
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateTable

from app.db.base import Base
from app.models import Building, City, GeographicFeature, GeospatialImportJob
from app.schemas.geospatial import (
    BuildingHeightProvenance,
    GeographicFeatureValidation,
    GeoJSONGeometry,
    OSMProvenance,
)


def feature_payload(**overrides):
    payload = {
        "city_id": uuid4(),
        "feature_type": "building",
        "geometry": {
            "type": "Polygon",
            "coordinates": [[[80.1, 13.0], [80.2, 13.0], [80.2, 13.1], [80.1, 13.0]]],
        },
        "provenance": {
            "source_dataset": "OpenStreetMap",
            "osm_element_type": "way",
            "osm_element_id": 123456,
            "source_version": "2026-12-01T00:00:00Z",
            "original_tags": {"building": "apartments", "height": "18 m"},
        },
    }
    payload.update(overrides)
    return payload


def test_geojson_validates_geographic_ranges_and_closed_polygon_rings() -> None:
    geometry = GeoJSONGeometry.model_validate(feature_payload()["geometry"])
    assert geometry.type == "Polygon"

    with pytest.raises(ValidationError, match="Invalid Point"):
        GeoJSONGeometry.model_validate({"type": "Point", "coordinates": [181, 13]})
    with pytest.raises(ValidationError, match="Invalid Polygon"):
        GeoJSONGeometry.model_validate(
            {"type": "Polygon", "coordinates": [[[80, 13], [80.1, 13], [80.2, 13]]]}
        )


def test_geographic_feature_requires_geometry_compatible_with_feature_type() -> None:
    feature = GeographicFeatureValidation.model_validate(feature_payload())
    assert feature.provenance.original_tags["height"] == "18 m"

    with pytest.raises(ValidationError, match="road requires"):
        GeographicFeatureValidation.model_validate(
            feature_payload(feature_type="road")
        )

    water_body = GeographicFeatureValidation.model_validate(
        feature_payload(
            feature_type="water_body",
            geometry={
                "type": "Polygon",
                "coordinates": [[[80.1, 13], [80.2, 13], [80.2, 13.1], [80.1, 13]]],
            },
        )
    )
    assert water_body.feature_type == "water_body"


def test_osm_provenance_pair_and_original_tags_are_preserved() -> None:
    provenance = OSMProvenance.model_validate(feature_payload()["provenance"])
    assert provenance.osm_element_type == "way"
    assert provenance.osm_element_id == 123456
    assert provenance.original_tags["building"] == "apartments"
    with pytest.raises(ValidationError, match="both be present"):
        OSMProvenance(source_dataset="OpenStreetMap", osm_element_type="node")


def test_estimated_building_height_requires_method_and_is_not_reported_as_sourced() -> None:
    with pytest.raises(ValidationError, match="requires an estimation method"):
        BuildingHeightProvenance(estimated_height_m=12)

    estimated = BuildingHeightProvenance(
        estimated_height_m=12, estimation_method="levels × documented floor-height assumption", confidence=0.6
    )
    sourced = BuildingHeightProvenance(source_height_m=18, source_height_raw="18 m")
    assert estimated.height_is_estimated is True
    assert sourced.height_is_estimated is False
    assert estimated.model_dump()["height_is_estimated"] is True


def test_feature_import_job_composite_foreign_key_enforces_city_isolation() -> None:
    constraint = next(
        item for item in GeographicFeature.__table__.foreign_key_constraints
        if item.name == "fk_geo_features_city_import_source"
    )
    assert [element.parent.name for element in constraint.elements] == ["city_id", "import_job_id", "source_dataset"]
    assert [element.target_fullname for element in constraint.elements] == [
        "geospatial_import_jobs.city_id", "geospatial_import_jobs.id", "geospatial_import_jobs.source_dataset"
    ]
    assert any(
        item.name == "uq_geo_import_jobs_city_id"
        for item in GeospatialImportJob.__table__.constraints
    )
    assert any(
        foreign_key.ondelete == "RESTRICT"
        for foreign_key in GeographicFeature.__table__.c.city_id.foreign_keys
    )


def test_geospatial_migration_is_additive_and_preserves_legacy_local_coordinates() -> None:
    assert "x" in Building.__table__.c and "y" in Building.__table__.c
    assert City.__table__.c.geographic_center_latitude.nullable
    assert City.__table__.c.geographic_center_longitude.nullable
    assert City.__table__.c.geographic_crs_srid.nullable
    assert "buildings" in Base.metadata.tables and "road_segments" in Base.metadata.tables

    geometry_index = next(
        index for index in GeographicFeature.__table__.indexes
        if index.name == "ix_geographic_features_geometry"
    )
    assert geometry_index.dialect_options["postgresql"]["using"] == "gist"
    ddl = str(CreateTable(GeographicFeature.__table__).compile(dialect=postgresql.dialect()))
    assert "geometry(GEOMETRY,4326)" in ddl
    assert "ST_IsValid(geometry)" in ddl
    assert "ck_geo_features_wgs84_coordinate_bounds" in ddl

    backend_dir = Path(__file__).resolve().parents[1]
    config = Config(str(backend_dir / "alembic.ini"))
    config.set_main_option("script_location", str(backend_dir / "alembic"))
    revision = ScriptDirectory.from_config(config).get_revision("0003_geospatial_foundation")
    assert revision.down_revision == "0002_city_model"
    revision_0004 = ScriptDirectory.from_config(config).get_revision("0004_geographic_source_geometry")
    assert revision_0004.down_revision == "0003_geospatial_foundation"
    revision_0005 = ScriptDirectory.from_config(config).get_revision("0005_import_category_counts")
    revision_0006 = ScriptDirectory.from_config(config).get_revision("0006_city_administrative_region")
    revision_0007 = ScriptDirectory.from_config(config).get_revision("0007_city_capability_config")
    assert revision_0005.down_revision == "0004_geographic_source_geometry"
    assert revision_0006.down_revision == "0005_import_category_counts"
    assert revision_0007.down_revision == "0006_city_administrative_region"
    assert City.__table__.c.administrative_region.nullable
    assert City.__table__.c.capability_config.nullable
    assert GeographicFeature.__table__.c.source_geometry.nullable

    migration_path = backend_dir / "alembic" / "versions" / "0003_geospatial_foundation.py"
    spec = spec_from_file_location("migration_0003", migration_path)
    assert spec and spec.loader
    migration = module_from_spec(spec)
    spec.loader.exec_module(migration)
    assert migration.revision == "0003_geospatial_foundation"


def test_geospatial_migration_downgrade_refuses_to_delete_imported_data(monkeypatch) -> None:
    backend_dir = Path(__file__).resolve().parents[1]
    migration_path = backend_dir / "alembic" / "versions" / "0003_geospatial_foundation.py"
    spec = spec_from_file_location("migration_0003_downgrade_guard", migration_path)
    assert spec and spec.loader
    migration = module_from_spec(spec)
    spec.loader.exec_module(migration)

    class Result:
        def scalar_one(self):
            return True

    class Bind:
        def execute(self, _statement):
            return Result()

    monkeypatch.setattr(migration.op, "get_bind", lambda: Bind())
    with pytest.raises(RuntimeError, match="Refusing to remove geospatial data"):
        migration.downgrade()


def test_city_capability_migration_downgrade_refuses_to_delete_configuration(monkeypatch) -> None:
    backend_dir = Path(__file__).resolve().parents[1]
    migration_path = backend_dir / "alembic" / "versions" / "0007_city_capability_config.py"
    spec = spec_from_file_location("migration_0007_downgrade_guard", migration_path)
    assert spec and spec.loader
    migration = module_from_spec(spec)
    spec.loader.exec_module(migration)

    class Result:
        def scalar_one(self):
            return True

    class Bind:
        def execute(self, _statement):
            return Result()

    monkeypatch.setattr(migration.op, "get_bind", lambda: Bind())
    with pytest.raises(RuntimeError, match="Refusing to remove configured city capabilities"):
        migration.downgrade()


