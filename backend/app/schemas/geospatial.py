import math
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, computed_field, model_validator

GeoJSONType = Literal["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon"]
FeatureType = Literal["building", "road", "green_space", "waterway", "water_body", "boundary", "public_facility", "other"]


def _valid_position(value: Any) -> bool:
    return (
        isinstance(value, (list, tuple))
        and len(value) == 2
        and all(isinstance(item, (int, float)) and math.isfinite(item) for item in value)
        and -180 <= value[0] <= 180
        and -90 <= value[1] <= 90
    )


def _valid_line(value: Any, *, ring: bool = False) -> bool:
    if not isinstance(value, (list, tuple)) or not all(_valid_position(item) for item in value):
        return False
    if ring:
        return len(value) >= 4 and list(value[0]) == list(value[-1])
    return len(value) >= 2


class GeoJSONGeometry(BaseModel):
    """Validated two-dimensional GeoJSON in longitude/latitude order (WGS84)."""

    model_config = ConfigDict(extra="forbid")

    type: GeoJSONType
    coordinates: Any

    @model_validator(mode="after")
    def validate_coordinates(self) -> "GeoJSONGeometry":
        coordinates = self.coordinates
        valid = False
        if self.type == "Point":
            valid = _valid_position(coordinates)
        elif self.type == "MultiPoint":
            valid = isinstance(coordinates, (list, tuple)) and len(coordinates) > 0 and all(
                _valid_position(point) for point in coordinates
            )
        elif self.type == "LineString":
            valid = _valid_line(coordinates)
        elif self.type == "MultiLineString":
            valid = isinstance(coordinates, (list, tuple)) and len(coordinates) > 0 and all(
                _valid_line(line) for line in coordinates
            )
        elif self.type == "Polygon":
            valid = isinstance(coordinates, (list, tuple)) and len(coordinates) > 0 and all(
                _valid_line(ring, ring=True) for ring in coordinates
            )
        elif self.type == "MultiPolygon":
            valid = isinstance(coordinates, (list, tuple)) and len(coordinates) > 0 and all(
                isinstance(polygon, (list, tuple))
                and len(polygon) > 0
                and all(_valid_line(ring, ring=True) for ring in polygon)
                for polygon in coordinates
            )
        if not valid:
            raise ValueError(f"Invalid {self.type} coordinates for 2D longitude/latitude GeoJSON.")
        return self


class OSMProvenance(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_dataset: str = Field(min_length=1, max_length=120)
    osm_element_type: Literal["node", "way", "relation"] | None = None
    osm_element_id: int | None = Field(default=None, gt=0)
    source_version: str | None = Field(default=None, max_length=160)
    original_tags: dict[str, Any] = Field(default_factory=dict)
    source_attributes: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_osm_identity(self) -> "OSMProvenance":
        if (self.osm_element_type is None) != (self.osm_element_id is None):
            raise ValueError("OSM element type and ID must either both be present or both be absent.")
        return self


class BuildingHeightProvenance(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_height_m: float | None = Field(default=None, gt=0)
    source_height_raw: str | None = Field(default=None, max_length=120)
    estimated_height_m: float | None = Field(default=None, gt=0)
    estimation_method: str | None = None
    uncertainty_m: float | None = Field(default=None, ge=0)
    confidence: float | None = Field(default=None, ge=0, le=1)

    @model_validator(mode="after")
    def require_estimation_method(self) -> "BuildingHeightProvenance":
        if self.estimated_height_m is not None and not self.estimation_method:
            raise ValueError("An estimated height requires an estimation method.")
        return self

    @computed_field
    @property
    def height_is_estimated(self) -> bool:
        return self.source_height_m is None and self.estimated_height_m is not None


class GeographicFeatureValidation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    city_id: UUID
    feature_type: FeatureType
    geometry: GeoJSONGeometry
    provenance: OSMProvenance
    height: BuildingHeightProvenance | None = None

    @model_validator(mode="after")
    def validate_geometry_for_feature(self) -> "GeographicFeatureValidation":
        expected = {
            "building": {"Polygon", "MultiPolygon"},
            "green_space": {"Polygon", "MultiPolygon"},
            "boundary": {"Polygon", "MultiPolygon"},
            "road": {"LineString", "MultiLineString"},
            "waterway": {"LineString", "MultiLineString"},
        }
        supported = expected.get(self.feature_type)
        if supported and self.geometry.type not in supported:
            raise ValueError(f"{self.feature_type} requires {', '.join(sorted(supported))} geometry.")
        if self.height is not None and self.feature_type != "building":
            raise ValueError("Height provenance is only valid for building features.")
        return self
