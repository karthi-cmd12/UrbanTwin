from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.dependencies import get_db
from app.schemas.city import CityDashboardOut, CityMapOut, CityOut, CitySummary
from app.services import city_service

router = APIRouter(prefix="/cities", tags=["cities"])
DbSession = Annotated[Session, Depends(get_db)]


@router.get("", response_model=list[CitySummary])
def list_cities(session: DbSession) -> list[CitySummary]:
    return city_service.list_cities(session)


@router.get("/{city_id}", response_model=CityOut)
def get_city(city_id: UUID, session: DbSession) -> CityOut:
    city = city_service.get_city(session, city_id)
    if city is None:
        raise HTTPException(status_code=404, detail="City not found")
    return city


@router.get("/{city_id}/map", response_model=CityMapOut)
def get_city_map(city_id: UUID, session: DbSession) -> CityMapOut:
    city_map = city_service.get_city_map(session, city_id)
    if city_map is None:
        raise HTTPException(status_code=404, detail="City not found")
    return city_map


@router.get("/{city_id}/dashboard", response_model=CityDashboardOut)
def get_city_dashboard(city_id: UUID, session: DbSession) -> CityDashboardOut:
    dashboard = city_service.get_city_dashboard(session, city_id)
    if dashboard is None:
        raise HTTPException(status_code=404, detail="City not found")
    return dashboard
