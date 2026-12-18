"""Boundary input validation; import is blocked unless provenance is usable."""

import json
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from shapely.geometry import shape
from shapely.validation import explain_validity


class BoundaryValidationError(ValueError):
    pass


@dataclass(frozen=True)
class ValidatedBoundary:
    geometry: Any
    manifest: dict[str, Any]


def validate_boundary(boundary_path: Path, manifest_path: Path) -> ValidatedBoundary:
    """Validate geometry and refuse an unlicensed or non-GCC clipping boundary."""
    try:
        data = json.loads(boundary_path.read_text(encoding="utf-8"))
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise BoundaryValidationError(f"Cannot read boundary source or manifest: {exc}") from exc

    features = data.get("features", []) if data.get("type") == "FeatureCollection" else [data]
    if len(features) != 1:
        raise BoundaryValidationError("Boundary GeoJSON must contain exactly one Polygon or MultiPolygon feature.")
    try:
        geometry = shape(features[0]["geometry"])
    except (KeyError, TypeError, ValueError) as exc:
        raise BoundaryValidationError(f"Boundary geometry is not valid GeoJSON: {exc}") from exc
    if geometry.geom_type not in {"Polygon", "MultiPolygon"} or geometry.is_empty:
        raise BoundaryValidationError("Boundary geometry must be a non-empty Polygon or MultiPolygon.")
    if not geometry.is_valid:
        raise BoundaryValidationError(f"Boundary geometry is invalid: {explain_validity(geometry)}")
    if manifest.get("crs") != "EPSG:4326":
        raise BoundaryValidationError("Boundary manifest must declare the transformed geometry CRS as EPSG:4326.")
    source = str(manifest.get("source_name", "")).lower()
    if "greater chennai corporation" not in source and "gcc" not in source:
        raise BoundaryValidationError("The clipping boundary source must identify Greater Chennai Corporation.")
    if not manifest.get("source_url") or not manifest.get("retrieved_at"):
        raise BoundaryValidationError("Boundary source URL and retrieval timestamp are required.")
    try:
        datetime.fromisoformat(str(manifest["retrieved_at"]))
    except (KeyError, TypeError, ValueError) as exc:
        raise BoundaryValidationError("Boundary retrieval timestamp must be ISO 8601.") from exc
    if not manifest.get("source_crs"):
        raise BoundaryValidationError("Boundary source CRS must be recorded before coordinate transformation.")
    if not manifest.get("transformation"):
        raise BoundaryValidationError("Boundary CRS transformation details must be documented.")
    license_name = manifest.get("license_name")
    if not license_name or str(license_name).strip().lower() in {"unknown", "not stated", "none"}:
        raise BoundaryValidationError(
            "Import blocked: GCC boundary reuse license is not documented. Obtain an explicit usable license before clipping/importing."
        )
    if not manifest.get("license_url"):
        raise BoundaryValidationError("Boundary license URL is required for attribution and redistribution review.")
    if not manifest.get("attribution"):
        raise BoundaryValidationError("Boundary source attribution text is required.")
    if manifest.get("validation_status") != "valid":
        raise BoundaryValidationError("Boundary manifest must record validation_status='valid'.")
    if manifest.get("authority_verified") is not True:
        raise BoundaryValidationError("Boundary authority has not been verified against the complete GCC area.")
    if manifest.get("coverage") != "complete_gcc":
        raise BoundaryValidationError("Boundary manifest must confirm complete Greater Chennai Corporation coverage.")
    comparison = manifest.get("reference_comparison", {})
    if comparison.get("status") == "mismatch":
        raise BoundaryValidationError(
            "Boundary mismatch with the GCC reference was recorded; refusing to clip OSM features to this geometry."
        )
    return ValidatedBoundary(geometry=geometry, manifest=manifest)
