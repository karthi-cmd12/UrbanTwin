from __future__ import annotations

from threading import RLock
from time import monotonic
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import City
from app.services.city_service import synthetic_module_enabled
from app.water.engine import WATER_ASSET_TYPES, WaterAsset, WaterEngine

_engines: dict[UUID, WaterEngine] = {}
_last_updates: dict[UUID, float] = {}
_lock = RLock()


def engine_for_city(session: Session, city_id: UUID) -> WaterEngine | None:
    with _lock:
        if city_id not in _engines:
            city = session.scalar(
                select(City).where(City.id == city_id).options(
                    selectinload(City.utility_assets), selectinload(City.sensors)
                )
            )
            if city is None:
                return None
            assets = []
            for asset in city.utility_assets:
                if asset.asset_type not in WATER_ASSET_TYPES:
                    continue
                sensors = tuple(sorted(sensor.code for sensor in city.sensors if sensor.asset_id == asset.id))
                generic_capacity = {"water_treatment": 900.0, "reservoir": 1200.0, "pump_station": 820.0}[asset.asset_type]
                assets.append(WaterAsset(
                    id=asset.id, code=asset.code, name=asset.name, asset_type=asset.asset_type,
                    x=asset.x, y=asset.y, recorded_status=asset.status,
                    capacity=generic_capacity, sensor_codes=sensors,
                ))
            if not synthetic_module_enabled(city, "water"):
                return None
            try:
                _engines[city_id] = WaterEngine(city.id, (city.center_x, city.center_y), assets)
            except ValueError:
                return None
            _last_updates[city_id] = monotonic()
        engine = _engines[city_id]
        now = monotonic()
        engine.advance(min(now - _last_updates.get(city_id, now), 10.0))
        _last_updates[city_id] = now
        return engine
