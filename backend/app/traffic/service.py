from __future__ import annotations

from threading import RLock
from time import monotonic
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import City
from app.services.city_service import synthetic_module_enabled
from app.traffic.engine import TrafficEngine
from app.traffic.routing import Edge, Node

_engines: dict[UUID, TrafficEngine] = {}
_last_updates: dict[UUID, float] = {}
_lock = RLock()


def engine_for_city(session: Session, city_id: UUID) -> TrafficEngine | None:
    with _lock:
        if city_id not in _engines:
            city = session.scalar(select(City).where(City.id == city_id).options(selectinload(City.intersections), selectinload(City.roads)))
            if city is None:
                return None
            if not synthetic_module_enabled(city, "traffic") or not city.roads or len(city.intersections) < 2:
                return None
            nodes = {node.id: Node(node.id, node.x, node.y, node.has_traffic_signal) for node in city.intersections}
            edges = {road.id: Edge(road.id, road.code, road.start_intersection_id, road.end_intersection_id, road.length_m, road.speed_limit_kph, road.lanes) for road in city.roads}
            try:
                _engines[city_id] = TrafficEngine(city_id, nodes, edges)
                _last_updates[city_id] = monotonic()
            except ValueError:
                return None
        engine = _engines[city_id]
        now = monotonic()
        engine.advance(min(now - _last_updates.get(city_id, now), 5.0))
        _last_updates[city_id] = now
        return engine


def current_traffic_conditions(city_id: UUID) -> tuple[set[UUID], dict[UUID, float]]:
    """Return live routing conditions without advancing or mutating the traffic runtime."""
    with _lock:
        engine = _engines.get(city_id)
        if engine is None:
            return set(), {}
        return set(engine.closed), engine.congestion_map()
