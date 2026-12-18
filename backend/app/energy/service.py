from __future__ import annotations

from threading import RLock
from time import monotonic
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.energy.engine import EnergyEngine, GridAsset
from app.models import City
from app.services.city_service import synthetic_module_enabled

_engines: dict[UUID, EnergyEngine] = {}
_last_updates: dict[UUID, float] = {}
_lock = RLock()

# Capacity parameters are part of the educational grid model. They supplement
# persisted asset identity/location and are deliberately separate from operations data.
NEXORA_CAPACITY_BY_CODE_KW = {"U001": 10_000.0, "U002": 4_700.0, "U003": 3_600.0}


def engine_for_city(session: Session, city_id: UUID) -> EnergyEngine | None:
    with _lock:
        if city_id not in _engines:
            city = session.scalar(select(City).where(City.id == city_id).options(selectinload(City.utility_assets), selectinload(City.sensors)))
            if city is None:
                return None
            if not synthetic_module_enabled(city, "energy"):
                return None
            assets = []
            for asset in city.utility_assets:
                if asset.asset_type not in {"substation", "transformer"}:
                    continue
                default_capacity = 9_000.0 if asset.asset_type == "substation" else 4_000.0
                capacity = (
                    NEXORA_CAPACITY_BY_CODE_KW.get(asset.code, default_capacity)
                    if getattr(city, "slug", None) == "nexora-city"
                    else default_capacity
                )
                voltage = 11.0 if asset.asset_type == "substation" else 0.415
                sensors = tuple(sorted(sensor.code for sensor in city.sensors if sensor.asset_id == asset.id))
                assets.append(GridAsset(asset.id, asset.code, asset.name, asset.asset_type, asset.x, asset.y, asset.status, capacity, voltage, sensors))
            if not any(asset.asset_type == "substation" for asset in assets) or not any(asset.asset_type == "transformer" for asset in assets):
                return None
            try:
                _engines[city_id] = EnergyEngine(city.id, (city.center_x, city.center_y), assets)
                _last_updates[city_id] = monotonic()
            except ValueError:
                return None
        engine = _engines[city_id]
        now = monotonic()
        engine.advance(min(now - _last_updates.get(city_id, now), 10.0))
        _last_updates[city_id] = now
        return engine
