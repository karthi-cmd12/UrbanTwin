from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class EnergySimulationStartIn(BaseModel):
    demand_intensity: float = Field(default=0.82, ge=0.2, le=2.0)
    simulation_speed: float = Field(default=1.0, ge=0.25, le=8.0)
    seed: int = Field(default=42, ge=0)


class EnergySimulationConfigIn(BaseModel):
    demand_intensity: float | None = Field(default=None, ge=0.2, le=2.0)
    simulation_speed: float | None = Field(default=None, ge=0.25, le=8.0)


class EnergySnapshotOut(BaseModel):
    model_config = ConfigDict(extra="allow")
    city_id: UUID
    status: str
    simulation_speed: float
    demand_intensity: float
    seed: int
    tick: int
    elapsed_seconds: float
    demand_kw: float
    generation_kw: float
    available_capacity_kw: float
    consumption_kwh: float
    utilization_pct: float
    active_substations: int
    overloaded_asset_ids: list[UUID]
    distribution_status: str
    grid_interrupted: bool
    districts: list[dict[str, Any]]
    assets: list[dict[str, Any]]
    history: list[dict[str, Any]]
    optimization: dict[str, Any] | None
    affected_districts: list[str]


class EnergyAssetOut(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: UUID
    code: str
    name: str
    asset_type: str
    x: float
    y: float
    operational_status: str
    capacity_kw: float
    current_load_kw: float
    utilization_pct: float
    health: str


class EnergyTransferOut(BaseModel):
    from_asset_id: UUID
    to_asset_id: UUID
    amount_kw: float = Field(ge=0)


class EnergyOptimizationOut(BaseModel):
    recommendation_only: Literal[True]
    demand_kw: float = Field(ge=0)
    recommended_total_load_kw: float = Field(ge=0)
    accounted_demand_kw: float = Field(ge=0)
    before_utilization_pct: dict[str, float]
    after_utilization_pct: dict[str, float]
    imbalance_before_pct: float = Field(ge=0)
    imbalance_after_pct: float = Field(ge=0)
    before_load_kw: dict[str, float]
    recommended_load_kw: dict[str, float]
    transfers: list[EnergyTransferOut]
    transfer_kw: float = Field(ge=0)
    overload_before_kw: float = Field(ge=0)
    overload_after_kw: float = Field(ge=0)
    overload_reduction_kw: float = Field(ge=0)
    remaining_unserved_kw: float = Field(ge=0)
    explanation: str
