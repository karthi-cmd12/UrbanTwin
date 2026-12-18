from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

BuildingCategory = Literal["residential", "commercial", "industrial", "hospital", "educational"]
UtilityType = Literal["substation", "transformer", "water_treatment", "reservoir", "pump_station"]


class AttributeResponse(BaseModel):
    """Response base that accepts ORM attributes and normal dictionaries."""

    model_config = ConfigDict(from_attributes=True)


class CapabilityStatus(BaseModel):
    available: bool
    mode: Literal["synthetic_simulation", "inventory_only", "unavailable"]
    status: Literal["available", "unavailable", "partially_available", "simulated", "live_connected", "not_configured"]
    reason: str
    live_feed_connected: bool = False


class CityCapabilities(BaseModel):
    geographic_2d: CapabilityStatus
    geographic_3d: CapabilityStatus
    traffic_simulation: CapabilityStatus
    energy_simulation: CapabilityStatus
    water_simulation: CapabilityStatus
    disaster_simulation: CapabilityStatus
    live_data: CapabilityStatus
    # Compatibility aliases retained for existing frontend clients.
    traffic: CapabilityStatus
    energy: CapabilityStatus
    water: CapabilityStatus
    disasters: CapabilityStatus
    analytics: CapabilityStatus
    scenarios: CapabilityStatus


def _unconfigured_capabilities() -> CityCapabilities:
    unavailable = CapabilityStatus(available=False, mode="unavailable", status="not_configured", reason="Capabilities were not provided by the city service.")
    spatial = CapabilityStatus(available=False, mode="unavailable", status="not_configured", reason="Geographic data is not registered.")
    return CityCapabilities(traffic=unavailable, energy=unavailable, water=unavailable, disasters=unavailable,
                           analytics=CapabilityStatus(available=True, mode="inventory_only", status="available", reason="Inventory only."),
                           scenarios=unavailable, geographic_2d=spatial, geographic_3d=spatial,
                           traffic_simulation=unavailable, energy_simulation=unavailable,
                           water_simulation=unavailable, disaster_simulation=unavailable,
                           live_data=CapabilityStatus(available=False, mode="unavailable", status="not_configured",
                                                      reason="No verified live data provider is configured."))


class CitySummary(AttributeResponse):
    id: UUID
    slug: str
    name: str
    description: str
    administrative_region: str | None = None
    is_simulated: bool
    geographic_center_latitude: float | None = None
    geographic_center_longitude: float | None = None
    geographic_crs_srid: int | None = None
    capabilities: CityCapabilities = Field(default_factory=_unconfigured_capabilities)


class CityOut(AttributeResponse):
    id: UUID
    slug: str
    name: str
    description: str
    administrative_region: str | None = None
    coordinate_system: str
    center_x: float
    center_y: float
    is_simulated: bool
    geographic_center_latitude: float | None = None
    geographic_center_longitude: float | None = None
    geographic_crs_srid: int | None = None
    capabilities: CityCapabilities = Field(default_factory=_unconfigured_capabilities)
    created_at: datetime


class IntersectionOut(AttributeResponse):
    id: UUID
    code: str
    name: str
    x: float
    y: float
    has_traffic_signal: bool


class RoadSegmentOut(AttributeResponse):
    id: UUID
    code: str
    name: str
    start_intersection_id: UUID
    end_intersection_id: UUID
    length_m: float = Field(gt=0)
    speed_limit_kph: int = Field(gt=0)
    lanes: int = Field(gt=0)
    coordinates: list[tuple[float, float]]


class BuildingOut(AttributeResponse):
    id: UUID
    code: str
    name: str
    category: BuildingCategory
    x: float
    y: float
    floors: int = Field(gt=0)
    footprint_width_m: float = Field(gt=0)
    footprint_depth_m: float = Field(gt=0)


class UtilityAssetOut(AttributeResponse):
    id: UUID
    code: str
    name: str
    asset_type: UtilityType
    x: float
    y: float
    status: str


class SensorOut(AttributeResponse):
    id: UUID
    code: str
    name: str
    sensor_type: str
    x: float
    y: float
    status: str
    asset_id: UUID | None


class CityMapOut(AttributeResponse):
    city: CityOut
    intersections: list[IntersectionOut]
    roads: list[RoadSegmentOut]
    buildings: list[BuildingOut]
    signals: list[IntersectionOut]
    utility_assets: list[UtilityAssetOut]
    sensors: list[SensorOut]


class DashboardMetrics(AttributeResponse):
    total_intersections: int = Field(ge=0)
    total_road_segments: int = Field(ge=0)
    total_buildings: int = Field(ge=0)
    average_posted_speed_limit_kph: float | None = Field(default=None, ge=0)
    energy_infrastructure_assets: int = Field(ge=0)
    water_infrastructure_assets: int = Field(ge=0)
    total_utility_assets: int = Field(ge=0)
    total_sensors: int = Field(ge=0)
    building_categories: dict[BuildingCategory, int]


class SystemStatus(AttributeResponse):
    data_source: Literal["synthetic_seed_data", "city_inventory"]
    traffic_model: Literal["synthetic_simulation", "unavailable"]
    live_sensor_feed: Literal["not_connected"]
    alerts: Literal["not_implemented"]


class CityDashboardOut(AttributeResponse):
    city: CityOut
    metrics: DashboardMetrics
    unavailable_metrics: list[Literal["vehicle_count", "congestion_level", "active_alerts"]]
    system_status: SystemStatus
