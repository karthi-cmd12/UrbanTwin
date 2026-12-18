from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.dependencies import get_db
from app.energy.engine import EnergyEngine
from app.energy.service import engine_for_city
from app.schemas.energy import (
    EnergyAssetOut,
    EnergyOptimizationOut,
    EnergySimulationConfigIn,
    EnergySimulationStartIn,
    EnergySnapshotOut,
)

router = APIRouter(prefix="/cities/{city_id}/energy", tags=["energy"])
DbSession = Annotated[Session, Depends(get_db)]


def get_engine(session: Session, city_id: UUID) -> EnergyEngine:
    engine = engine_for_city(session, city_id)
    if engine is None:
        raise HTTPException(status_code=404, detail="City or energy network not found")
    return engine


@router.get("", response_model=EnergySnapshotOut)
def current_energy(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()


@router.get("/statistics", response_model=EnergySnapshotOut)
def energy_statistics(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()


@router.get("/assets", response_model=list[EnergyAssetOut])
def energy_assets(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()["assets"]


@router.get("/simulation", response_model=EnergySnapshotOut)
def simulation_state(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()


@router.post("/simulation/start", response_model=EnergySnapshotOut)
def start_simulation(city_id: UUID, payload: EnergySimulationStartIn, session: DbSession):
    engine = get_engine(session, city_id)
    engine.start(payload.demand_intensity, payload.simulation_speed, payload.seed)
    return engine.snapshot()


@router.post("/simulation/pause", response_model=EnergySnapshotOut)
def pause_simulation(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.pause()
    return engine.snapshot()


@router.post("/simulation/resume", response_model=EnergySnapshotOut)
def resume_simulation(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.resume()
    return engine.snapshot()


@router.post("/simulation/stop", response_model=EnergySnapshotOut)
def stop_simulation(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.stop()
    return engine.snapshot()


@router.patch("/simulation/config", response_model=EnergySnapshotOut)
def update_config(city_id: UUID, payload: EnergySimulationConfigIn, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        engine.configure(**payload.model_dump(exclude_unset=True))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return engine.snapshot()


@router.post("/optimization", response_model=EnergyOptimizationOut)
def optimize_distribution(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).optimize()


@router.post("/assets/{asset_id}/failure")
def fail_asset(city_id: UUID, asset_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        affected = engine.fail_asset(asset_id)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Power asset not found") from error
    snapshot = engine.snapshot()
    return {"snapshot": snapshot, "impact": {"affected_districts": affected, "affected_assets": [item["id"] for item in snapshot["assets"] if item["operational_status"] == "failed"], "unserved_demand_kw": round(sum(item["unserved_kw"] for item in snapshot["districts"]), 1), "recovery_status": "restore the failed asset to reconnect its districts"}}


@router.post("/assets/{asset_id}/restore", response_model=EnergySnapshotOut)
def restore_asset(city_id: UUID, asset_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        engine.restore_asset(asset_id)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Power asset not found") from error
    return engine.snapshot()


@router.post("/grid/interruption", response_model=EnergySnapshotOut)
def interrupt_grid(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.interrupt_grid()
    return engine.snapshot()


@router.post("/grid/restore", response_model=EnergySnapshotOut)
def restore_grid(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.restore_grid()
    return engine.snapshot()
