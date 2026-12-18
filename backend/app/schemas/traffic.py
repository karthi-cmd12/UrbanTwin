from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class TrafficConfigIn(BaseModel):
    density: float | None = Field(default=None, ge=0, le=1)
    simulation_speed: float | None = Field(default=None, ge=0.25, le=8)


class SimulationStartIn(BaseModel):
    density: float = Field(default=0.45, ge=0, le=1)
    simulation_speed: float = Field(default=1, ge=0.25, le=8)
    seed: int = Field(default=42, ge=0)


class RouteRequest(BaseModel):
    origin_intersection_id: UUID
    destination_intersection_id: UUID
    algorithm: Literal["dijkstra", "astar"] = "astar"


class TrafficSnapshotOut(BaseModel):
    model_config = ConfigDict(extra="allow")
    city_id: UUID
    status: Literal["stopped", "running", "paused"]
    simulation_speed: float
    density: float
    seed: int
    tick: int
    total_vehicles: int
    average_speed_kph: float | None
    congestion_pct: float
    closed_road_ids: list[UUID]
    roads: list[dict]
    vehicles: list[dict]
    signals: list[dict]
    last_optimized_route: dict | None
    reroutes: list[dict]
