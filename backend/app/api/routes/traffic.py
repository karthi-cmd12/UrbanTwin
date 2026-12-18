from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.dependencies import get_db
from app.schemas.traffic import RouteRequest, SimulationStartIn, TrafficConfigIn, TrafficSnapshotOut
from app.traffic.engine import TrafficEngine
from app.traffic.service import engine_for_city

router = APIRouter(prefix="/cities/{city_id}/traffic", tags=["traffic"])
DbSession = Annotated[Session, Depends(get_db)]


def get_engine(session: Session, city_id: UUID) -> TrafficEngine:
    engine = engine_for_city(session, city_id)
    if engine is None:
        raise HTTPException(status_code=404, detail="City or traffic network not found")
    return engine


@router.get("", response_model=TrafficSnapshotOut)
def current_traffic(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()


@router.get("/statistics")
def traffic_statistics(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()


@router.get("/vehicles")
def vehicle_positions(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()["vehicles"]


@router.post("/simulation/start", response_model=TrafficSnapshotOut)
def start_simulation(city_id: UUID, payload: SimulationStartIn, session: DbSession):
    engine = get_engine(session, city_id)
    engine.start(payload.density, payload.simulation_speed, payload.seed)
    return engine.snapshot()


@router.post("/simulation/pause", response_model=TrafficSnapshotOut)
def pause_simulation(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.pause()
    return engine.snapshot()


@router.post("/simulation/resume", response_model=TrafficSnapshotOut)
def resume_simulation(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.resume()
    return engine.snapshot()


@router.post("/simulation/stop", response_model=TrafficSnapshotOut)
def stop_simulation(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.stop()
    return engine.snapshot()


@router.patch("/simulation/config", response_model=TrafficSnapshotOut)
def update_config(city_id: UUID, payload: TrafficConfigIn, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        engine.configure(**payload.model_dump(exclude_unset=True))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return engine.snapshot()


@router.get("/roads/{road_id}")
def road_condition(city_id: UUID, road_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    road = next((item for item in engine.snapshot()["roads"] if item["road_id"] == str(road_id)), None)
    if road is None:
        raise HTTPException(status_code=404, detail="Road not found")
    return road


@router.post("/roads/{road_id}/close")
def close_road(city_id: UUID, road_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        reroutes = engine.close_road(road_id)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Road not found") from error
    return {"snapshot": engine.snapshot(), "reroutes": reroutes}


@router.post("/roads/{road_id}/reopen", response_model=TrafficSnapshotOut)
def reopen_road(city_id: UUID, road_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        engine.reopen_road(road_id)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Road not found") from error
    return engine.snapshot()


@router.post("/routes")
def optimize_route(city_id: UUID, payload: RouteRequest, session: DbSession):
    engine = get_engine(session, city_id)
    if payload.origin_intersection_id not in engine.nodes or payload.destination_intersection_id not in engine.nodes:
        raise HTTPException(status_code=404, detail="Intersection not found in city")
    try:
        return engine.route(payload.origin_intersection_id, payload.destination_intersection_id, payload.algorithm)
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
