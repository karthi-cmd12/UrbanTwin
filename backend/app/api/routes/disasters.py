from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.dependencies import get_db
from app.disasters.engine import DisasterEngine
from app.disasters.service import engine_for_city
from app.schemas.disaster import (
    DisasterConfigIn,
    DisasterSnapshotOut,
    DisasterStartIn,
    DisasterStatisticsOut,
    DisasterZonesOut,
    DispatchOut,
    EmergencyDispatchIn,
    EmergencyUnitOut,
    EvacuationResultOut,
    EvacuationRouteIn,
    FireCreateIn,
    FireCreateOut,
    FloodCreateIn,
    FloodCreateOut,
    IncidentCreateIn,
    IncidentOut,
    IncidentStatusIn,
    IncidentStatusOut,
    IncidentType,
    Severity,
    UnitCompleteOut,
)

router = APIRouter(prefix="/cities/{city_id}/disasters", tags=["disasters"])
DbSession = Annotated[Session, Depends(get_db)]


def get_engine(session: Session, city_id: UUID) -> DisasterEngine:
    engine = engine_for_city(session, city_id)
    if engine is None:
        raise HTTPException(status_code=404, detail="City or stored road network not found")
    return engine


def incident_output(engine: DisasterEngine, incident_id: UUID) -> dict:
    incident = next((item for item in engine.snapshot()["incidents"] if item["id"] == incident_id), None)
    if incident is None:
        raise HTTPException(status_code=404, detail="Incident not found")
    return incident


@router.get("", response_model=DisasterSnapshotOut)
def disaster_dashboard(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()


@router.get("/statistics", response_model=DisasterStatisticsOut)
def disaster_statistics(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).statistics()


@router.get("/incidents", response_model=list[IncidentOut])
def list_incidents(
    city_id: UUID,
    session: DbSession,
    incident_type: Annotated[IncidentType | None, Query()] = None,
    severity: Annotated[Severity | None, Query()] = None,
    status: Annotated[str | None, Query()] = None,
):
    incidents = get_engine(session, city_id).snapshot()["incidents"]
    if incident_type:
        incidents = [item for item in incidents if item["incident_type"] == incident_type]
    if severity:
        incidents = [item for item in incidents if item["severity"] == severity]
    if status:
        incidents = [item for item in incidents if item["status"] == status.upper()]
    return incidents


@router.get("/zones", response_model=DisasterZonesOut)
def disaster_zones(city_id: UUID, session: DbSession):
    snapshot = get_engine(session, city_id).snapshot()
    return {"flood_zones": snapshot["flood_zones"], "safe_zones": snapshot["safe_zones"]}


@router.get("/simulation", response_model=DisasterSnapshotOut)
def disaster_simulation(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()


@router.post("/simulation/start", response_model=DisasterSnapshotOut)
def start_simulation(city_id: UUID, payload: DisasterStartIn, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        engine.start(payload.scenario, payload.rainfall_intensity_mm_h, payload.rainfall_duration_h, payload.simulation_speed)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return engine.snapshot()


@router.post("/simulation/pause", response_model=DisasterSnapshotOut)
def pause_simulation(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.pause()
    return engine.snapshot()


@router.post("/simulation/resume", response_model=DisasterSnapshotOut)
def resume_simulation(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.resume()
    return engine.snapshot()


@router.post("/simulation/stop", response_model=DisasterSnapshotOut)
def stop_simulation(city_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    engine.stop()
    return engine.snapshot()


@router.patch("/simulation/config", response_model=DisasterSnapshotOut)
def configure_simulation(city_id: UUID, payload: DisasterConfigIn, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        engine.configure(**payload.model_dump(exclude_unset=True))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return engine.snapshot()


@router.post("/flood", response_model=FloodCreateOut, status_code=201)
def create_flood(city_id: UUID, payload: FloodCreateIn, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        incident = engine.create_flood(payload.scenario, payload.rainfall_intensity_mm_h, payload.rainfall_duration_h)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return {"snapshot": engine.snapshot(), "incident": incident_output(engine, incident.id)}


@router.post("/fire", response_model=FireCreateOut, status_code=201)
def create_fire(city_id: UUID, payload: FireCreateIn, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        incident = engine.create_fire(payload.building_id, payload.severity, payload.duration_minutes)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Building not found in city") from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return {"snapshot": engine.snapshot(), "incident": incident_output(engine, incident.id)}


@router.post("/incidents", response_model=IncidentStatusOut, status_code=201)
def create_incident(city_id: UUID, payload: IncidentCreateIn, session: DbSession):
    engine = get_engine(session, city_id)
    min_x, min_y, max_x, max_y = engine.bounds
    if not min_x - 100 <= payload.x <= max_x + 100 or not min_y - 100 <= payload.y <= max_y + 100:
        raise HTTPException(status_code=422, detail="Incident coordinates must be within or near the city model")
    if payload.related_building_id and not any(item.id == payload.related_building_id for item in engine.buildings):
        raise HTTPException(status_code=404, detail="Building not found in city")
    if payload.related_road_id and payload.related_road_id not in engine.edges:
        raise HTTPException(status_code=404, detail="Road not found in city")
    if payload.related_utility_id and not any(item.id == payload.related_utility_id for item in engine.utilities):
        raise HTTPException(status_code=404, detail="Utility asset not found in city")
    incident = engine.create_incident(payload.incident_type, payload.title, payload.description, payload.x, payload.y, payload.severity, payload.related_building_id, payload.related_road_id, payload.related_utility_id)
    return {"snapshot": engine.snapshot(), "incident": incident_output(engine, incident.id)}


@router.post("/incidents/{incident_id}/status", response_model=IncidentStatusOut)
def update_incident_status(city_id: UUID, incident_id: UUID, payload: IncidentStatusIn, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        engine.update_incident_status(incident_id, payload.status)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Incident not found") from error
    return {"snapshot": engine.snapshot(), "incident": incident_output(engine, incident_id)}


@router.post("/evacuation/routes", response_model=EvacuationResultOut)
def evacuation_routes(city_id: UUID, payload: EvacuationRouteIn, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        return engine.plan_evacuation(payload.origin_intersection_id, payload.safe_zone_id, payload.algorithm)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Intersection or safe zone not found in city") from error
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error


@router.get("/emergency-units", response_model=list[EmergencyUnitOut])
def emergency_units(city_id: UUID, session: DbSession):
    return get_engine(session, city_id).snapshot()["emergency_units"]


@router.post("/emergency-units/dispatch", response_model=DispatchOut)
def dispatch_emergency_units(city_id: UUID, payload: EmergencyDispatchIn, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        dispatched = engine.dispatch(payload.incident_id, payload.unit_ids)
    except KeyError as error:
        detail = "Incident not found" if error.args[0] == "incident" else "Emergency unit not found"
        raise HTTPException(status_code=404, detail=detail) from error
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    if not dispatched:
        raise HTTPException(status_code=409, detail="No available compatible unit has a valid route to this incident")
    return {"snapshot": engine.snapshot(), "dispatched": dispatched, "message": "Synthetic response unit dispatched on a currently passable route."}


@router.post("/emergency-units/{unit_id}/complete", response_model=UnitCompleteOut)
def complete_emergency_unit(city_id: UUID, unit_id: UUID, session: DbSession):
    engine = get_engine(session, city_id)
    try:
        unit = engine.complete_unit(unit_id)
    except KeyError as error:
        raise HTTPException(status_code=404, detail="Emergency unit not found") from error
    output = next(item for item in engine.snapshot()["emergency_units"] if item["id"] == unit.id)
    return {"snapshot": engine.snapshot(), "unit": output}
