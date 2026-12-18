from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.dependencies import get_db
from app.schemas.water import (
    WaterAssetOut,
    WaterFailureOut,
    WaterIsolationOut,
    WaterLeakImpactOut,
    WaterOptimizationOut,
    WaterPipelineOut,
    WaterRepairOut,
    WaterSimulationConfigIn,
    WaterSimulationStartIn,
    WaterSnapshotOut,
)
from app.water.engine import WaterEngine
from app.water.service import engine_for_city

router = APIRouter(prefix="/cities/{city_id}/water", tags=["water"])
DbSession = Annotated[Session, Depends(get_db)]


class LeakRequest(BaseModel):
    severity: Literal["low", "medium", "high"] = "high"


def get_engine(session: Session, city_id: UUID) -> WaterEngine:
    engine = engine_for_city(session, city_id)
    if engine is None:
        raise HTTPException(status_code=404, detail="City or required stored water assets not found")
    return engine


def get_pipeline(engine: WaterEngine, pipeline_id: UUID) -> str:
    pipe = next((item for item in engine.pipelines.values() if item.id == pipeline_id), None)
    if pipe is None:
        raise HTTPException(status_code=404, detail="Pipeline not found in city water network")
    return pipe.code


@router.get("", response_model=WaterSnapshotOut)
def current_water(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()


@router.get("/statistics", response_model=WaterSnapshotOut)
def water_statistics(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()


@router.get("/assets", response_model=list[WaterAssetOut])
def water_assets(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()["assets"]


@router.get("/pipelines", response_model=list[WaterPipelineOut])
def water_pipelines(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()["pipelines"]


@router.get("/simulation", response_model=WaterSnapshotOut)
def water_simulation(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()


@router.post("/simulation/start", response_model=WaterSnapshotOut)
def start_water(city_id: UUID, payload: WaterSimulationStartIn, session: DbSession):
    engine = get_engine(session, city_id)
    engine.start(payload.demand_intensity, payload.simulation_speed, payload.seed)
    return engine.snapshot()


@router.post("/simulation/pause", response_model=WaterSnapshotOut)
def pause_water(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.pause()
    return engine.snapshot()


@router.post("/simulation/resume", response_model=WaterSnapshotOut)
def resume_water(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.resume()
    return engine.snapshot()


@router.post("/simulation/stop", response_model=WaterSnapshotOut)
def stop_water(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.stop()
    return engine.snapshot()


@router.patch("/simulation/config", response_model=WaterSnapshotOut)
def configure_water(city_id: UUID, payload: WaterSimulationConfigIn, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        engine.configure(**payload.model_dump(exclude_unset=True))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return engine.snapshot()


@router.post("/optimization", response_model=WaterOptimizationOut)
def optimize_water(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).optimize()


@router.post("/pipelines/{pipeline_id}/leak", response_model=WaterLeakImpactOut)
def leak_pipeline(city_id: UUID, pipeline_id: UUID, payload: LeakRequest, session: DbSession):
    engine = get_engine(session, city_id)
    code = get_pipeline(engine, pipeline_id)
    engine.leak_pipeline(pipeline_id, payload.severity)
    snapshot = engine.snapshot()
    alert = next((item for item in snapshot["alerts"] if item["pipeline_code"] == code), None)
    return {"snapshot": snapshot, "alert": alert}


@router.post("/pipelines/{pipeline_id}/rupture", response_model=WaterLeakImpactOut)
def rupture_pipeline(city_id: UUID, pipeline_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    code = get_pipeline(engine, pipeline_id)
    engine.leak_pipeline(pipeline_id, "high")
    snapshot = engine.snapshot()
    alert = next((item for item in snapshot["alerts"] if item["pipeline_code"] == code), None)
    return {"snapshot": snapshot, "alert": alert}


@router.post("/pipelines/{pipeline_id}/isolate", response_model=WaterIsolationOut)
def isolate_pipeline(city_id: UUID, pipeline_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        impact = engine.isolate_pipeline(pipeline_id)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Pipeline not found in city water network") from error
    return {"snapshot": engine.snapshot(), "impact": impact}


@router.post("/pipelines/{pipeline_id}/repair", response_model=WaterRepairOut)
def repair_pipeline(city_id: UUID, pipeline_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        engine.repair_pipeline(pipeline_id)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Pipeline not found in city water network") from error
    return {"snapshot": engine.snapshot(), "recovery_status": "pipeline repaired, reopened, and returned to baseline leakage"}


@router.post("/pipelines/{pipeline_id}/failure", response_model=WaterSnapshotOut)
def fail_pipeline(city_id: UUID, pipeline_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        engine.fail_pipeline(pipeline_id)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Pipeline not found in city water network") from error
    return engine.snapshot()


@router.post("/assets/{asset_id}/failure", response_model=WaterFailureOut)
def fail_asset(city_id: UUID, asset_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        affected_districts = engine.fail_asset(asset_id)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Water asset not found in city") from error
    snapshot = engine.snapshot()
    return {"snapshot": snapshot, "impact": {"affected_districts": affected_districts, "affected_assets": [UUID(item["id"]) for item in snapshot["assets"] if item["operational_status"] == "failed"], "unserved_demand_m3h": snapshot["unserved_m3h"], "recovery_status": "restore the failed water asset to resume its modeled function"}}


@router.post("/assets/{asset_id}/restore", response_model=WaterSnapshotOut)
def restore_asset(city_id: UUID, asset_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        engine.restore_asset(asset_id)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Water asset not found in city") from error
    return engine.snapshot()


@router.post("/grid/interruption", response_model=WaterSnapshotOut)
def interrupt_water_grid(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.interrupt_grid()
    return engine.snapshot()


@router.post("/grid/restore", response_model=WaterSnapshotOut)
def restore_water_grid(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.restore_grid()
    return engine.snapshot()
