from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class WaterSimulationStartIn(BaseModel):
    demand_intensity: float = Field(default=0.88, ge=0.2, le=2.0)
    simulation_speed: float = Field(default=1.0, ge=0.25, le=8.0)
    seed: int = Field(default=42, ge=0)


class WaterSimulationConfigIn(BaseModel):
    demand_intensity: float | None = Field(default=None, ge=0.2, le=2.0)
    simulation_speed: float | None = Field(default=None, ge=0.25, le=8.0)
    supply_factor: float | None = Field(default=None, ge=0.3, le=1.0)


class WaterAssetOut(BaseModel):
    id: UUID
    code: str
    name: str
    asset_type: Literal["water_treatment", "reservoir", "pump_station"]
    x: float
    y: float
    recorded_status: str
    operational_status: str
    capacity: float = Field(ge=0)
    current_load: float = Field(ge=0)
    utilization_pct: float = Field(ge=0)
    sensor_codes: list[str]
    reservoir_level_m3: float | None = Field(default=None, ge=0)


class WaterPipelineOut(BaseModel):
    id: UUID
    code: str
    name: str
    start_node: str
    end_node: str
    length_m: float = Field(gt=0)
    capacity_m3h: float = Field(gt=0)
    flow_m3h: float = Field(ge=0)
    pressure_bar: float = Field(ge=0)
    operational_status: Literal["normal", "low_pressure", "leaking", "failed", "isolated"]
    leakage_pct: float = Field(ge=0, le=100)
    leakage_m3h: float = Field(ge=0)
    coordinates: list[tuple[float, float]]
    flow_direction: Literal["start_to_end", "end_to_start", "both", "none"]
    affected_districts: list[str]
    detected: bool


class WaterDistrictOut(BaseModel):
    name: str
    demand_m3h: float = Field(ge=0)
    distributed_m3h: float = Field(ge=0)
    unserved_m3h: float = Field(ge=0)
    consumption_m3: float = Field(ge=0)


class WaterAlertOut(BaseModel):
    pipeline_id: UUID
    pipeline_code: str
    severity: Literal["low", "medium", "high"]
    leakage_m3h: float = Field(ge=0)
    pressure_bar: float = Field(ge=0)
    affected_districts: list[str]
    message: str


class WaterHistoryOut(BaseModel):
    elapsed_seconds: float = Field(ge=0)
    demand_m3h: float = Field(ge=0)
    distributed_m3h: float = Field(ge=0)
    reservoir_level_m3: float = Field(ge=0)
    leakage_m3h: float = Field(ge=0)
    districts: dict[str, float]


class WaterMassBalanceOut(BaseModel):
    treated_m3h: float
    reservoir_inflow_m3h: float
    reservoir_withdrawal_m3h: float
    reservoir_change_m3h: float
    distributed_plus_loss_m3h: float
    demand_accounted_m3h: float


class WaterOptimizationOut(BaseModel):
    recommendation_only: Literal[True]
    demand_m3h: float
    current_distribution_m3h: dict[str, float]
    recommended_distribution_m3h: dict[str, float]
    distributed_before_m3h: float
    distributed_after_m3h: float
    reallocated_m3h: float
    water_loss_reduction_m3h: float
    availability_improvement_m3h: float
    remaining_unserved_m3h: float
    accounted_demand_m3h: float
    explanation: str


class WaterSnapshotOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    city_id: UUID
    status: Literal["stopped", "running", "paused"]
    simulation_speed: float
    demand_intensity: float
    supply_factor: float
    seed: int
    tick: int
    elapsed_seconds: float
    demand_m3h: float
    treated_supply_m3h: float
    distributed_m3h: float
    pump_flow_m3h: float
    available_supply_m3h: float
    unserved_m3h: float
    reservoir_level_m3: float
    reservoir_capacity_m3: float
    reservoir_pct: float
    treatment_capacity_m3h: float
    treatment_utilization_pct: float
    pump_capacity_m3h: float
    pump_utilization_pct: float
    water_loss_m3h: float
    water_loss_pct: float
    leakage_volume_m3: float
    pipeline_network_health: Literal["normal", "degraded", "critical"]
    distribution_status: Literal["normal", "constrained", "outage"]
    grid_interrupted: bool
    assets: list[WaterAssetOut]
    pipelines: list[WaterPipelineOut]
    districts: list[WaterDistrictOut]
    alerts: list[WaterAlertOut]
    history: list[WaterHistoryOut]
    optimization: WaterOptimizationOut | None
    affected_districts: list[str]
    mass_balance: WaterMassBalanceOut
    model_note: str


class WaterLeakImpactOut(BaseModel):
    snapshot: WaterSnapshotOut
    alert: WaterAlertOut | None


class WaterIsolationImpact(BaseModel):
    affected_districts: list[str]
    distributed_before_m3h: float
    distributed_after_m3h: float
    unserved_after_m3h: float


class WaterIsolationOut(BaseModel):
    snapshot: WaterSnapshotOut
    impact: WaterIsolationImpact


class WaterFailureImpact(BaseModel):
    affected_districts: list[str]
    affected_assets: list[UUID]
    unserved_demand_m3h: float
    recovery_status: str


class WaterFailureOut(BaseModel):
    snapshot: WaterSnapshotOut
    impact: WaterFailureImpact


class WaterRepairOut(BaseModel):
    snapshot: WaterSnapshotOut
    recovery_status: str
