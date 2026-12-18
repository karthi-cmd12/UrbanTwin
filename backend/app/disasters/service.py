from __future__ import annotations

from threading import RLock
from time import monotonic
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.disasters.engine import BuildingRecord, DisasterEngine, UtilityRecord
from app.models import City, RoadSegment
from app.services.city_service import synthetic_module_enabled
from app.traffic.routing import Edge, Node
from app.traffic.service import current_traffic_conditions

_engines: dict[UUID, DisasterEngine] = {}
_last_updates: dict[UUID, float] = {}
_lock = RLock()


def engine_for_city(session: Session, city_id: UUID) -> DisasterEngine | None:
    with _lock:
        engine = _engines.get(city_id)
        if engine is None:
            city = session.scalar(
                select(City).where(City.id == city_id).options(
                    selectinload(City.intersections),
                    selectinload(City.roads).selectinload(RoadSegment.start_intersection),
                    selectinload(City.roads).selectinload(RoadSegment.end_intersection),
                    selectinload(City.buildings),
                    selectinload(City.utility_assets),
                )
            )
            if city is None:
                return None
            if not synthetic_module_enabled(city, "disaster"):
                return None
            nodes = {node.id: Node(node.id, node.x, node.y, node.has_traffic_signal) for node in city.intersections}
            edges = {road.id: Edge(road.id, road.code, road.start_intersection_id, road.end_intersection_id, road.length_m, road.speed_limit_kph, road.lanes) for road in city.roads}
            buildings = [BuildingRecord(item.id, item.code, item.name, item.category, item.x, item.y, item.footprint_width_m, item.footprint_depth_m) for item in city.buildings]
            utilities = [UtilityRecord(item.id, item.code, item.name, item.asset_type, item.x, item.y, item.status) for item in city.utility_assets]
            try:
                engine = DisasterEngine(city.id, (city.center_x, city.center_y), nodes, edges, buildings, utilities)
            except ValueError:
                return None
            _engines[city_id] = engine
            _last_updates[city_id] = monotonic()
        closed_roads, congestion = current_traffic_conditions(city_id)
        engine.set_traffic_conditions(closed_roads, congestion)
        now = monotonic()
        engine.advance(min(now - _last_updates.get(city_id, now), 5.0))
        _last_updates[city_id] = now
        return engine
