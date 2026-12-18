from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

Severity = Literal["LOW", "MODERATE", "HIGH", "CRITICAL"]
IncidentStatus = Literal["DETECTED", "ACTIVE", "RESPONDING", "CONTAINED", "RESOLVED"]
IncidentType = Literal["flood", "fire", "infrastructure", "power", "water"]
SimulationStatus = Literal["running", "paused", "stopped"]


class DisasterInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DisasterConfigIn(DisasterInput):
    simulation_speed: float | None = Field(default=None, ge=0.25, le=8)
    scenario: Literal["light", "moderate", "heavy", "extreme"] | None = None
    rainfall_intensity_mm_h: float | None = Field(default=None, ge=0, le=200)
    rainfall_duration_h: float | None = Field(default=None, ge=0.1, le=24)


class DisasterStartIn(DisasterConfigIn):
    scenario: Literal["light", "moderate", "heavy", "extreme"] = "moderate"


class FloodCreateIn(DisasterInput):
    scenario: Literal["light", "moderate", "heavy", "extreme"] = "heavy"
    rainfall_intensity_mm_h: float | None = Field(default=None, ge=0, le=200)
    rainfall_duration_h: float | None = Field(default=None, ge=0.1, le=24)


class FireCreateIn(DisasterInput):
    building_id: UUID
    severity: Severity = "MODERATE"
    duration_minutes: float = Field(default=30, ge=1, le=240)


class IncidentCreateIn(DisasterInput):
    incident_type: Literal["infrastructure", "power", "water"]
    title: str = Field(min_length=3, max_length=140)
    description: str = Field(default="", max_length=1000)
    x: float
    y: float
    severity: Severity = "MODERATE"
    related_building_id: UUID | None = None
    related_road_id: UUID | None = None
    related_utility_id: UUID | None = None


class IncidentStatusIn(DisasterInput):
    status: IncidentStatus


class EvacuationRouteIn(DisasterInput):
    origin_intersection_id: UUID
    safe_zone_id: UUID
    algorithm: Literal["dijkstra", "astar"] = "astar"


class EmergencyDispatchIn(DisasterInput):
    incident_id: UUID
    unit_ids: list[UUID] = Field(default_factory=list, max_length=6)


class IncidentOut(BaseModel):
    id: UUID
    incident_type: IncidentType
    title: str
    description: str
    x: float
    y: float
    related_building_id: UUID | None
    related_road_id: UUID | None
    related_utility_id: UUID | None
    severity: Severity
    status: IncidentStatus
    elapsed_seconds: float = Field(ge=0)
    duration_seconds: float | None
    affected_districts: list[str]
    affected_building_ids: list[UUID]
    affected_road_ids: list[UUID]
    affected_intersection_ids: list[UUID]
    affected_utility_ids: list[UUID]
    affected_safe_zone_ids: list[UUID]
    assigned_unit_ids: list[UUID]
    impact_level: Severity
    response_priorities: list[str]
    hazard_radius_m: float | None
    contained: bool
    resolved: bool


class FloodZoneOut(BaseModel):
    id: UUID
    x: float
    y: float
    radius_m: float = Field(gt=0)
    elevation_m: float
    depth_m: float = Field(ge=0)
    severity: Severity
    susceptibility: float = Field(ge=0.35, le=1.45)


class UtilityExposureOut(BaseModel):
    id: UUID
    code: str
    name: str
    asset_type: str
    recorded_status: str
    flood_depth_m: float = Field(ge=0)
    fire_exposed: bool
    hazard_types: list[Literal["flood", "fire", "infrastructure", "power", "water"]]


class SafeZoneOut(BaseModel):
    id: UUID
    code: str
    name: str
    x: float
    y: float
    intersection_id: UUID
    capacity: int = Field(gt=0)
    occupancy: int = Field(ge=0)
    safety_status: Literal["available", "unsafe", "full"]


class EmergencyUnitOut(BaseModel):
    id: UUID
    code: str
    vehicle_type: Literal["ambulance", "fire_engine", "rescue_vehicle"]
    home_location: dict[str, float | UUID]
    x: float
    y: float
    status: Literal["AVAILABLE", "DISPATCHED", "EN_ROUTE", "ARRIVED", "BUSY", "RETURNING"]
    assigned_incident_id: UUID | None
    assigned_route_road_ids: list[UUID]
    route_intersection_ids: list[UUID]
    estimated_arrival_seconds: float | None
    available: bool


class EvacuationRouteOut(BaseModel):
    id: UUID
    rank: int = Field(ge=1)
    road_ids: list[UUID]
    intersection_ids: list[UUID]
    distance_m: float = Field(ge=0)
    estimated_travel_time_s: float = Field(ge=0)
    simulated_recommendation: bool
    origin_intersection_id: UUID | None = None
    safe_zone_id: UUID | None = None
    status: Literal["PLANNED"] | None = None


class DisasterHistoryOut(BaseModel):
    elapsed_seconds: float = Field(ge=0)
    active_incidents: int = Field(ge=0)
    resolved_incidents: int = Field(ge=0)
    flooded_roads: int = Field(ge=0)
    affected_buildings: int = Field(ge=0)
    severity_counts: dict[str, int]


class DisasterSnapshotOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    city_id: UUID
    status: SimulationStatus
    simulation_speed: float
    scenario: Literal["light", "moderate", "heavy", "extreme"]
    rainfall_intensity_mm_h: float = Field(ge=0)
    rainfall_duration_h: float = Field(gt=0)
    rainfall_elapsed_h: float = Field(ge=0)
    rainfall_active: bool
    tick: int = Field(ge=0)
    elapsed_seconds: float = Field(ge=0)
    incidents: list[IncidentOut]
    active_incidents: int = Field(ge=0)
    total_incidents: int = Field(ge=0)
    incidents_by_type: dict[str, int]
    incidents_by_severity: dict[str, int]
    flood_alerts: int = Field(ge=0)
    fire_alerts: int = Field(ge=0)
    affected_building_count: int = Field(ge=0)
    affected_road_count: int = Field(ge=0)
    affected_intersection_count: int = Field(ge=0)
    affected_utility_count: int = Field(ge=0)
    affected_districts: list[str]
    affected_utilities: list[UtilityExposureOut]
    closed_road_ids: list[UUID]
    hazard_road_ids: list[UUID]
    flood_zones: list[FloodZoneOut]
    safe_zones: list[SafeZoneOut]
    emergency_units: list[EmergencyUnitOut]
    dispatched_units: int = Field(ge=0)
    available_units: int = Field(ge=0)
    active_evacuation_routes: list[EvacuationRouteOut]
    history: list[DisasterHistoryOut]
    impact_level: Severity
    model_note: str


class DisasterStatisticsOut(BaseModel):
    city_id: UUID
    status: SimulationStatus
    scenario: str
    active_incidents: int
    total_incidents: int
    incidents_by_type: dict[str, int]
    incidents_by_severity: dict[str, int]
    flood_alerts: int
    fire_alerts: int
    affected_building_count: int
    affected_road_count: int
    affected_intersection_count: int
    affected_utility_count: int
    affected_districts: list[str]
    available_units: int
    dispatched_units: int
    active_evacuation_routes: list[EvacuationRouteOut]
    impact_level: Severity
    history: list[DisasterHistoryOut]


class DisasterZonesOut(BaseModel):
    flood_zones: list[FloodZoneOut]
    safe_zones: list[SafeZoneOut]


class FloodCreateOut(BaseModel):
    snapshot: DisasterSnapshotOut
    incident: IncidentOut


class FireCreateOut(BaseModel):
    snapshot: DisasterSnapshotOut
    incident: IncidentOut


class IncidentStatusOut(BaseModel):
    snapshot: DisasterSnapshotOut
    incident: IncidentOut


class EvacuationResultOut(BaseModel):
    status: Literal["routes_available", "no_safe_route"]
    algorithm: Literal["dijkstra", "astar"]
    origin_intersection_id: UUID
    safe_zone_id: UUID
    routes: list[EvacuationRouteOut]
    message: str


class DispatchOut(BaseModel):
    snapshot: DisasterSnapshotOut
    dispatched: list[EmergencyUnitOut]
    message: str


class UnitCompleteOut(BaseModel):
    snapshot: DisasterSnapshotOut
    unit: EmergencyUnitOut
