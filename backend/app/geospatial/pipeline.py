"""Streaming, city-scoped OSM extraction, clipping, and persistence."""

import os
import shutil
import subprocess
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from shapely import from_wkb, to_wkb
from shapely.validation import make_valid

from app.geospatial.boundary import ValidatedBoundary

try:
    import osmium
except ImportError:  # pragma: no cover - environment dependent
    osmium = None


ROAD_CLASSES = {
    "motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link",
    "secondary", "secondary_link", "tertiary", "tertiary_link", "unclassified",
    "residential", "living_street", "service", "road", "pedestrian", "track", "path",
    "footway", "cycleway", "bridleway", "steps", "busway",
}
GREEN_TAGS = {"leisure": {"park", "garden", "nature_reserve", "recreation_ground"},
              "landuse": {"grass", "forest", "meadow", "recreation_ground", "village_green"},
              "natural": {"wood", "grassland", "scrub"}}
WATER_TAGS = {"natural": {"water", "bay", "wetland"}, "landuse": {"reservoir", "basin"},
              "water": {"lake", "pond", "reservoir", "river", "canal", "stream"}}
WATERWAY_TAGS = {"river", "canal", "stream", "drain", "ditch", "riverbank", "tidal_channel"}
FACILITY_TAGS = {"amenity", "healthcare", "shop", "tourism", "public_transport", "office", "education"}


@dataclass(frozen=True)
class FeatureRecord:
    feature_type: str
    element_type: str
    element_id: int
    source_version: str | None
    tags: dict[str, str]
    attributes: dict[str, Any]
    source_wkb: bytes
    clipped_wkb: bytes
    source_height_m: float | None = None
    source_height_raw: str | None = None
    estimated_height_m: float | None = None
    height_estimation_method: str | None = None
    height_uncertainty_m: float | None = None
    height_confidence: float | None = None


def classify(tags: dict[str, str], geometry_type: str) -> str | None:
    """Classify only tagged OSM features; no inferred/fabricated categories."""
    polygonal = geometry_type in {"Polygon", "MultiPolygon"}
    if tags.get("building") or tags.get("building:part"):
        return "building" if polygonal else None
    if tags.get("highway") in ROAD_CLASSES:
        return "road" if not polygonal else None
    if polygonal and any(tags.get(key) in values for key, values in GREEN_TAGS.items()):
        return "green_space"
    if any(tags.get(key) in values for key, values in WATER_TAGS.items()):
        return "water_body" if polygonal else "waterway"
    if tags.get("waterway") in WATERWAY_TAGS:
        return "water_body" if polygonal else "waterway"
    if tags.get("boundary") == "administrative" and polygonal:
        return "boundary"
    if any(tags.get(key) for key in FACILITY_TAGS):
        return "public_facility"
    return None


def parse_height(tags: dict[str, str]) -> tuple[float | None, str | None, float | None, str | None, float | None, float | None]:
    raw = tags.get("height")
    source_height = None
    if raw:
        normalized = raw.strip().lower().replace("meters", "m").replace("meter", "m").replace("metres", "m").replace("metre", "m")
        try:
            source_height = float(normalized.removesuffix("m").strip())
            if source_height <= 0:
                source_height = None
        except ValueError:
            source_height = None
    if source_height is not None:
        return source_height, raw, None, None, None, None
    levels = tags.get("building:levels")
    try:
        floors = float(levels) if levels else 0
    except ValueError:
        floors = 0
    if floors > 0:
        return None, raw, floors * 3.0, "building:levels × 3.0 m/floor (display estimate)", 3.0, 0.5
    return None, raw, None, None, None, None


def clip_geometry(source: Any, boundary: Any) -> tuple[Any, Any] | None:
    """Repair validly repairable input, clip it, and preserve original geometry separately."""
    if source.is_empty:
        return None
    original = source
    source_family = source.geom_type
    if not source.is_valid:
        source = make_valid(source)
    clipped = source.intersection(boundary)
    if clipped.is_empty:
        return None
    if not clipped.is_valid:
        clipped = make_valid(clipped)
    wanted = {"Polygon", "MultiPolygon"} if source_family in {"Polygon", "MultiPolygon"} else (
        {"LineString", "MultiLineString"} if source_family in {"LineString", "MultiLineString"} else {"Point", "MultiPoint"}
    )
    parts = [clipped] if clipped.geom_type in wanted else [part for part in getattr(clipped, "geoms", []) if part.geom_type in wanted]
    if not parts:
        return None
    if len(parts) == 1:
        clipped = parts[0]
    else:
        from shapely.geometry import GeometryCollection, MultiLineString, MultiPoint, MultiPolygon
        kind = parts[0].geom_type
        if kind == "Polygon":
            clipped = MultiPolygon(parts)
        elif kind == "LineString":
            clipped = MultiLineString(parts)
        elif kind == "Point":
            clipped = MultiPoint(parts)
        else:
            clipped = GeometryCollection(parts)
    return original, clipped


def _tags(osm_tags: Any) -> dict[str, str]:
    return {tag.k: tag.v for tag in osm_tags}


class OSMStream:
    """Stream geometries from an Osmium polygon extract and send bounded batches."""

    def __init__(self, boundary: ValidatedBoundary, emit: Callable[[list[FeatureRecord]], None], batch_size: int = 500,
                 categories: set[str] | None = None, progress: Callable[[Counter[str]], None] | None = None):
        if osmium is None:
            raise RuntimeError("Install the optional import dependencies: pip install -e '.[import]'")
        self.boundary = boundary
        self.emit = emit
        self.batch_size = batch_size
        self.categories = categories
        self.progress = progress
        self.batches = 0
        self.batch: list[FeatureRecord] = []
        self.counts: Counter[str] = Counter()
        self.errors: Counter[str] = Counter()
        self.error_samples: list[dict[str, str]] = []
        self.factory = osmium.geom.WKBFactory()

    def record_error(self, element_type: str, element_id: int, error: Exception) -> None:
        self.errors[type(error).__name__] += 1
        if len(self.error_samples) < 100:
            self.error_samples.append({
                "element": f"{element_type}/{element_id}",
                "error": type(error).__name__,
                "message": str(error)[:500],
            })

    def _push(self, feature_type: str, element_type: str, element_id: int, version: int, tags: dict[str, str], attrs: dict[str, Any], geom: Any) -> None:
        feature = classify(tags, geom.geom_type)
        if feature != feature_type or (self.categories is not None and feature not in self.categories):
            return
        result = clip_geometry(geom, self.boundary.geometry)
        if result is None:
            return
        original, clipped = result
        height = parse_height(tags) if feature == "building" else (None, None, None, None, None, None)
        self.batch.append(FeatureRecord(
            feature, element_type, int(element_id), str(version) if version else None, tags, attrs,
            to_wkb(original), to_wkb(clipped), *height,
        ))
        self.counts[feature] += 1
        if len(self.batch) >= self.batch_size:
            self.flush()

    def flush(self) -> None:
        if self.batch:
            self.emit(self.batch)
            self.batch.clear()
            self.batches += 1
            if self.progress is not None and self.batches % 10 == 0:
                self.progress(self.counts)

    def process(self, pbf: Path) -> Counter[str]:
        outer = self
        class Handler(osmium.SimpleHandler):
            def way(self, way: Any) -> None:
                tags = _tags(way.tags)
                feature = classify(tags, "LineString")
                if feature != "road":
                    return
                try:
                    geom = from_wkb(bytes.fromhex(outer.factory.create_linestring(way)))
                    refs = [int(node.ref) for node in way.nodes]
                    outer._push("road", "way", way.id, way.version, tags, {"node_refs": refs}, geom)
                except Exception as exc:  # noqa: BLE001 - isolate and record malformed source elements
                    outer.record_error("way", way.id, exc)

            def area(self, area: Any) -> None:
                tags = _tags(area.tags)
                try:
                    geom = from_wkb(bytes.fromhex(outer.factory.create_multipolygon(area)))
                    element_type = "way" if area.from_way() else "relation"
                    outer._push(classify(tags, geom.geom_type) or "", element_type, area.orig_id(),
                                getattr(area, "version", None), tags, {}, geom)
                except Exception as exc:  # noqa: BLE001 - isolate and record malformed source elements
                    outer.record_error("area", area.id, exc)

            def node(self, node: Any) -> None:
                tags = _tags(node.tags)
                if not any(tags.get(key) for key in FACILITY_TAGS):
                    return
                try:
                    geom = from_wkb(bytes.fromhex(outer.factory.create_point(node.location)))
                    outer._push("public_facility", "node", node.id, node.version, tags, {}, geom)
                except Exception as exc:  # noqa: BLE001 - isolate and record malformed source elements
                    outer.record_error("node", node.id, exc)

        Handler().apply_file(str(pbf), locations=True, idx="sparse_mem_map")
        self.flush()
        return self.counts


def extract_pbf(source: Path, boundary_path: Path, output: Path) -> Path:
    executable = shutil.which("osmium")
    if not executable:
        raise RuntimeError("The osmium-tool executable is required; install osmium-tool and retry.")
    complete_marker = output.with_suffix(output.suffix + ".complete")
    if output.exists() and complete_marker.exists():
        return output
    if output.exists():
        output.unlink()
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_name(f"{output.stem}.part{output.suffix}")
    if temporary.exists():
        temporary.unlink()
    command = [executable, "extract", "--polygon", str(boundary_path), "--strategy", "smart", "--output", str(temporary), str(source)]
    subprocess.run(command, check=True)
    os.replace(temporary, output)
    complete_marker.write_text("smart polygon extract completed\n", encoding="utf-8")
    return output
