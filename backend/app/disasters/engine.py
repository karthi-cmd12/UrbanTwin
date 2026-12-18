from __future__ import annotations

from dataclasses import dataclass, field
from math import cos, hypot, sin
from typing import Any, Literal
from uuid import UUID, uuid5

from app.traffic.routing import Edge, Node, Route, find_route

Severity = Literal["LOW", "MODERATE", "HIGH", "CRITICAL"]
IncidentStatus = Literal["DETECTED", "ACTIVE", "RESPONDING", "CONTAINED", "RESOLVED"]
IncidentType = Literal["flood", "fire", "infrastructure", "power", "water"]
FLOOD_PRESETS: dict[str, tuple[float, float]] = {
    "light": (18.0, 1.0), "moderate": (42.0, 2.0), "heavy": (80.0, 3.0), "extreme": (150.0, 4.0),
}
SEVERITY_SCORE = {"LOW": 0, "MODERATE": 1, "HIGH": 2, "CRITICAL": 3}
SEVERITIES: tuple[Severity, ...] = ("LOW", "MODERATE", "HIGH", "CRITICAL")
FIRE_RADII = {"LOW": 24.0, "MODERATE": 45.0, "HIGH": 78.0, "CRITICAL": 115.0}
FIRE_GROWTH_M_PER_MIN = {"LOW": 1.2, "MODERATE": 2.4, "HIGH": 4.0, "CRITICAL": 5.5}
FLOOD_RUNOFF_FACTOR = 0.64
FLOOD_DRAINAGE_MM_PER_HOUR = 14.0
FLOOD_CELL_SIZE_M = 90.0
# Depth at which the model reports a shallow-water advisory. Road closures
# remain governed by the separate, substantially deeper closure threshold.
FLOOD_ADVISORY_DEPTH_M = 0.005
FLOOD_ROAD_CLOSURE_DEPTH_M = 0.3


@dataclass(frozen=True)
class BuildingRecord:
    id: UUID
    code: str
    name: str
    category: str
    x: float
    y: float
    footprint_width_m: float
    footprint_depth_m: float


@dataclass(frozen=True)
class UtilityRecord:
    id: UUID
    code: str
    name: str
    asset_type: str
    x: float
    y: float
    recorded_status: str


@dataclass
class Incident:
    id: UUID
    incident_type: IncidentType
    title: str
    description: str
    x: float
    y: float
    severity: Severity
    status: IncidentStatus
    elapsed_seconds: float
    related_building_id: UUID | None = None
    related_road_id: UUID | None = None
    related_utility_id: UUID | None = None
    duration_seconds: float | None = None
    affected_districts: list[str] = field(default_factory=list)
    assigned_unit_ids: list[UUID] = field(default_factory=list)
    contained: bool = False
    resolved: bool = False


@dataclass
class EmergencyUnit:
    id: UUID
    code: str
    vehicle_type: Literal["ambulance", "fire_engine", "rescue_vehicle"]
    home_node_id: UUID
    x: float
    y: float
    status: Literal["AVAILABLE", "DISPATCHED", "EN_ROUTE", "ARRIVED", "BUSY", "RETURNING"] = "AVAILABLE"
    assigned_incident_id: UUID | None = None
    assigned_route: list[UUID] = field(default_factory=list)
    route_intersections: list[UUID] = field(default_factory=list)
    route_distance_m: float = 0.0
    eta_seconds: float | None = None
    route_progress_m: float = 0.0


class DisasterEngine:
    """Synthetic city hazards and response state built from persisted city geometry."""

    def __init__(
        self,
        city_id: UUID,
        center: tuple[float, float],
        nodes: dict[UUID, Node],
        edges: dict[UUID, Edge],
        buildings: list[BuildingRecord],
        utilities: list[UtilityRecord],
    ) -> None:
        if not nodes or not edges:
            raise ValueError("Disaster simulation requires the stored city road network")
        self.city_id = city_id
        self.center = center
        self.nodes = dict(sorted(nodes.items(), key=lambda pair: str(pair[0])))
        self.edges = dict(sorted(edges.items(), key=lambda pair: str(pair[0])))
        self.buildings = sorted(buildings, key=lambda item: item.code)
        self.utilities = sorted(utilities, key=lambda item: item.code)
        coordinates = [(node.x, node.y) for node in self.nodes.values()]
        coordinates.extend((building.x, building.y) for building in self.buildings)
        self.bounds = (
            min(point[0] for point in coordinates), min(point[1] for point in coordinates),
            max(point[0] for point in coordinates), max(point[1] for point in coordinates),
        )
        self.status = "stopped"
        self.simulation_speed = 1.0
        self.scenario = "moderate"
        self.rainfall_intensity_mm_h, self.rainfall_duration_h = FLOOD_PRESETS[self.scenario]
        self.elapsed_seconds = 0.0
        self.tick = 0
        self.rain_elapsed_seconds = 0.0
        self.incidents: dict[UUID, Incident] = {}
        self.history: list[dict[str, Any]] = []
        self.evacuation_routes: dict[UUID, dict[str, Any]] = {}
        self.traffic_closed_roads: set[UUID] = set()
        self.traffic_congestion: dict[UUID, float] = {}
        self.safe_zones = self._build_safe_zones()
        self.units = self._build_units()
        self._record_history()

    def _build_safe_zones(self) -> list[dict[str, Any]]:
        min_x, min_y, max_x, max_y = self.bounds
        targets = [((min_x + max_x) / 2, min_y), (max_x, (min_y + max_y) / 2), ((min_x + max_x) / 2, max_y)]
        chosen: list[UUID] = []
        zones = []
        for index, (x, y) in enumerate(targets, 1):
            node = min(
                (item for item in self.nodes.values() if item.id not in chosen),
                key=lambda item: (hypot(item.x - x, item.y - y), str(item.id)),
            )
            chosen.append(node.id)
            zone_id = uuid5(self.city_id, f"safe-zone:{index}")
            zones.append({"id": zone_id, "code": f"SZ-{index:02d}", "name": ("North Civic Assembly", "East Transit Assembly", "South Community Assembly")[index - 1], "x": node.x, "y": node.y, "intersection_id": node.id, "capacity": 500 + 100 * index, "occupancy": 0})
        return zones

    def _build_units(self) -> dict[UUID, EmergencyUnit]:
        fleet = ("ambulance", "ambulance", "fire_engine", "fire_engine", "rescue_vehicle", "rescue_vehicle")
        nodes = list(self.nodes.values())
        units: dict[UUID, EmergencyUnit] = {}
        for index, vehicle_type in enumerate(fleet, 1):
            node = nodes[(index - 1) * (len(nodes) - 1) // (len(fleet) - 1)]
            unit_id = uuid5(self.city_id, f"emergency-unit:{index}")
            units[unit_id] = EmergencyUnit(unit_id, f"ER-{index:03d}", vehicle_type, node.id, node.x, node.y)
        return units

    def set_traffic_conditions(self, closed: set[UUID], congestion: dict[UUID, float]) -> None:
        self.traffic_closed_roads = closed.intersection(self.edges)
        self.traffic_congestion = {key: min(1.0, max(0.0, value)) for key, value in congestion.items() if key in self.edges}

    def configure(self, simulation_speed: float | None = None, scenario: str | None = None, rainfall_intensity_mm_h: float | None = None, rainfall_duration_h: float | None = None) -> None:
        if simulation_speed is not None and not 0.25 <= simulation_speed <= 8:
            raise ValueError("simulation_speed must be between 0.25 and 8")
        if scenario is not None and scenario not in FLOOD_PRESETS:
            raise ValueError("scenario must be light, moderate, heavy, or extreme")
        preset = FLOOD_PRESETS[scenario or self.scenario]
        intensity = preset[0] if rainfall_intensity_mm_h is None and scenario is not None else rainfall_intensity_mm_h
        duration = preset[1] if rainfall_duration_h is None and scenario is not None else rainfall_duration_h
        intensity = self.rainfall_intensity_mm_h if intensity is None else intensity
        duration = self.rainfall_duration_h if duration is None else duration
        if not 0 <= intensity <= 200:
            raise ValueError("rainfall_intensity_mm_h must be between 0 and 200")
        if not 0.1 <= duration <= 24:
            raise ValueError("rainfall_duration_h must be between 0.1 and 24")
        if simulation_speed is not None:
            self.simulation_speed = simulation_speed
        if scenario is not None:
            self.scenario = scenario
        self.rainfall_intensity_mm_h = intensity
        self.rainfall_duration_h = duration

    def start(self, scenario: str | None = None, rainfall_intensity_mm_h: float | None = None, rainfall_duration_h: float | None = None, simulation_speed: float | None = None) -> None:
        self.configure(simulation_speed, scenario, rainfall_intensity_mm_h, rainfall_duration_h)
        self.status = "running"
        self.elapsed_seconds = 0.0
        self.rain_elapsed_seconds = 0.0
        self.tick = 0
        self.history.clear()
        active = self._active_flood()
        if active is None and (self.rainfall_intensity_mm_h > 0):
            incident = self._new_incident("flood", f"{self.scenario.title()} rainfall event", "Synthetic rainfall and runoff scenario across the modeled city.", *self.center, "LOW")
            self.incidents[incident.id] = incident
        self._record_history()

    def pause(self) -> None:
        if self.status == "running":
            self.status = "paused"

    def resume(self) -> None:
        if self.status in {"stopped", "paused"}:
            self.status = "running"

    def stop(self) -> None:
        self.status = "stopped"

    def _new_incident(self, incident_type: IncidentType, title: str, description: str, x: float, y: float, severity: Severity, related_building_id: UUID | None = None, related_road_id: UUID | None = None, related_utility_id: UUID | None = None) -> Incident:
        incident_id = uuid5(self.city_id, f"incident:{self.tick}:{len(self.incidents)}:{incident_type}:{related_building_id or related_road_id or related_utility_id or title}")
        return Incident(incident_id, incident_type, title, description, x, y, severity, "ACTIVE", self.elapsed_seconds, related_building_id, related_road_id, related_utility_id)

    def _active_flood(self) -> Incident | None:
        return next((item for item in self.incidents.values() if item.incident_type == "flood" and not item.resolved), None)

    def create_flood(self, scenario: str, intensity: float | None = None, duration: float | None = None) -> Incident:
        if scenario not in FLOOD_PRESETS:
            raise ValueError("scenario must be light, moderate, heavy, or extreme")
        self.configure(scenario=scenario, rainfall_intensity_mm_h=intensity, rainfall_duration_h=duration)
        incident = self._active_flood()
        if incident is None:
            incident = self._new_incident("flood", f"{scenario.title()} rainfall event", "Synthetic rainfall and runoff scenario across the modeled city.", *self.center, "LOW")
            self.incidents[incident.id] = incident
        incident.title = f"{scenario.title()} rainfall event"
        incident.status = "ACTIVE"
        incident.resolved = False
        self.rain_elapsed_seconds = 0.0
        self.status = "running"
        return incident

    def create_fire(self, building_id: UUID, severity: Severity, duration_minutes: float = 30.0) -> Incident:
        building = next((item for item in self.buildings if item.id == building_id), None)
        if building is None:
            raise KeyError(building_id)
        self.configure_fire(severity, duration_minutes)
        existing = next((item for item in self.incidents.values() if item.incident_type == "fire" and item.related_building_id == building_id and not item.resolved), None)
        if existing:
            return existing
        incident = self._new_incident("fire", f"Building fire · {building.name}", "Illustrative fire spread model centered on a persisted city building.", building.x, building.y, severity, building_id)
        incident.duration_seconds = duration_minutes * 60
        self.incidents[incident.id] = incident
        self.status = "running"
        return incident

    def configure_fire(self, severity: Severity, duration_minutes: float) -> None:
        if severity not in SEVERITIES:
            raise ValueError("severity must be LOW, MODERATE, HIGH, or CRITICAL")
        if not 1 <= duration_minutes <= 240:
            raise ValueError("duration_minutes must be between 1 and 240")

    def create_incident(self, incident_type: IncidentType, title: str, description: str, x: float, y: float, severity: Severity, related_building_id: UUID | None = None, related_road_id: UUID | None = None, related_utility_id: UUID | None = None) -> Incident:
        duplicate = next((item for item in self.incidents.values() if item.incident_type == incident_type and item.related_building_id == related_building_id and item.related_road_id == related_road_id and item.related_utility_id == related_utility_id and item.status != "RESOLVED" and hypot(item.x - x, item.y - y) < 1), None)
        if duplicate:
            return duplicate
        incident = self._new_incident(incident_type, title, description, x, y, severity, related_building_id, related_road_id, related_utility_id)
        self.incidents[incident.id] = incident
        self.status = "running"
        return incident

    def update_incident_status(self, incident_id: UUID, status: IncidentStatus) -> Incident:
        incident = self.incidents.get(incident_id)
        if incident is None:
            raise KeyError(incident_id)
        incident.status = status
        incident.contained = status == "CONTAINED"
        incident.resolved = status == "RESOLVED"
        if incident.resolved:
            for unit in self.units.values():
                if unit.assigned_incident_id == incident_id:
                    self._release_unit(unit)
        return incident

    def _flood_elapsed_hours(self) -> float:
        return min(self.rain_elapsed_seconds / 3600, self.rainfall_duration_h)

    def _flood_depth(self, x: float, y: float) -> float:
        wet_hours = self._flood_elapsed_hours()
        if wet_hours <= 0 or self.rainfall_intensity_mm_h <= 0:
            return 0.0
        elapsed_hours = self.rain_elapsed_seconds / 3600
        rain_mm = self.rainfall_intensity_mm_h * wet_hours * FLOOD_RUNOFF_FACTOR
        drained_mm = max(0.0, elapsed_hours - wet_hours) * FLOOD_DRAINAGE_MM_PER_HOUR
        base_mm = max(0.0, rain_mm - drained_mm)
        # A deterministic low-lying susceptibility surface, explicitly not real terrain.
        return round(base_mm * self._susceptibility(x, y) / 1000, 4)

    def _susceptibility(self, x: float, y: float) -> float:
        dx, dy = x - self.center[0], y - self.center[1]
        terrain = 0.5 + 0.25 * sin((x + 31) / 145) + 0.2 * cos((y - 17) / 130) - 0.18 * sin((dx + dy) / 180)
        return min(1.45, max(0.35, 1.5 - terrain))

    def _fire_radius(self, incident: Incident) -> float:
        if incident.resolved:
            return 0.0
        base = FIRE_RADII[incident.severity]
        if incident.contained:
            return max(8.0, base + FIRE_GROWTH_M_PER_MIN[incident.severity] * incident.elapsed_seconds / 60 - max(0, self.elapsed_seconds - incident.elapsed_seconds) / 60 * 4)
        duration_scale = min(1.0, incident.elapsed_seconds / 1800)
        return base + FIRE_GROWTH_M_PER_MIN[incident.severity] * incident.elapsed_seconds / 60 * duration_scale

    @staticmethod
    def _point_segment_distance(px: float, py: float, start: Node, end: Node) -> float:
        dx, dy = end.x - start.x, end.y - start.y
        denom = dx * dx + dy * dy
        if denom == 0:
            return hypot(px - start.x, py - start.y)
        ratio = min(1.0, max(0.0, ((px - start.x) * dx + (py - start.y) * dy) / denom))
        return hypot(px - (start.x + ratio * dx), py - (start.y + ratio * dy))

    def _affected(self) -> dict[str, Any]:
        fire_incidents = [item for item in self.incidents.values() if item.incident_type == "fire" and not item.resolved]
        reported_incidents = [item for item in self.incidents.values() if item.incident_type in {"infrastructure", "power", "water"} and not item.resolved]
        flood_building_depths = {item.id: self._flood_depth(item.x, item.y) for item in self.buildings}
        building_fire = {item.id: max((self._fire_radius(fire) - hypot(item.x - fire.x, item.y - fire.y) + max(item.footprint_width_m, item.footprint_depth_m) / 2 for fire in fire_incidents), default=-1) for item in self.buildings}
        affected_buildings = {item.id for item in self.buildings if flood_building_depths[item.id] >= FLOOD_ADVISORY_DEPTH_M or building_fire[item.id] >= 0 or any(hypot(item.x - incident.x, item.y - incident.y) <= 100 for incident in reported_incidents)}
        road_depths: dict[UUID, float] = {}
        road_fire: dict[UUID, bool] = {}
        for edge in self.edges.values():
            start, end = self.nodes[edge.start], self.nodes[edge.end]
            midpoint_x, midpoint_y = (start.x + end.x) / 2, (start.y + end.y) / 2
            road_depths[edge.id] = max(self._flood_depth(start.x, start.y), self._flood_depth(midpoint_x, midpoint_y), self._flood_depth(end.x, end.y))
            road_fire[edge.id] = any(self._point_segment_distance(fire.x, fire.y, start, end) <= self._fire_radius(fire) for fire in fire_incidents)
        road_incidents = {edge.id for edge in self.edges.values() if any(self._point_segment_distance(incident.x, incident.y, self.nodes[edge.start], self.nodes[edge.end]) <= 100 for incident in reported_incidents)}
        affected_roads = {road_id for road_id, depth in road_depths.items() if depth >= FLOOD_ADVISORY_DEPTH_M} | {road_id for road_id, affected in road_fire.items() if affected} | road_incidents
        closed_roads = {road_id for road_id, depth in road_depths.items() if depth >= FLOOD_ROAD_CLOSURE_DEPTH_M} | {road_id for road_id, affected in road_fire.items() if affected} | road_incidents
        affected_intersections = {node_id for node_id, node in self.nodes.items() if self._flood_depth(node.x, node.y) >= FLOOD_ADVISORY_DEPTH_M or any(hypot(node.x - fire.x, node.y - fire.y) <= self._fire_radius(fire) for fire in fire_incidents) or any(hypot(node.x - incident.x, node.y - incident.y) <= 100 for incident in reported_incidents)}
        utility_exposure = []
        for utility in self.utilities:
            depth = self._flood_depth(utility.x, utility.y)
            fires = [fire for fire in fire_incidents if hypot(utility.x - fire.x, utility.y - fire.y) <= self._fire_radius(fire)]
            reports = [item for item in reported_incidents if item.related_utility_id == utility.id or hypot(utility.x - item.x, utility.y - item.y) <= 100]
            if depth >= FLOOD_ADVISORY_DEPTH_M or fires or reports:
                utility_exposure.append({"id": utility.id, "code": utility.code, "name": utility.name, "asset_type": utility.asset_type, "recorded_status": utility.recorded_status, "flood_depth_m": depth, "fire_exposed": bool(fires), "hazard_types": (["flood"] if depth >= FLOOD_ADVISORY_DEPTH_M else []) + (["fire"] if fires else []) + [item.incident_type for item in reports]})
        zones = self._flood_zones()
        districts = sorted({self._district_name(x, y) for x, y in [(self.nodes[node].x, self.nodes[node].y) for node in affected_intersections]})
        return {"affected_building_ids": affected_buildings, "affected_road_ids": affected_roads, "closed_road_ids": closed_roads, "affected_intersection_ids": affected_intersections, "affected_utilities": utility_exposure, "affected_districts": districts, "road_depths": road_depths, "zones": zones, "fire_incidents": fire_incidents, "building_fire": building_fire}

    def _district_name(self, x: float, y: float) -> str:
        dx = x - self.center[0]
        if abs(dx) < 150:
            return "Central District"
        return "East District" if dx > 0 else "West District"

    def _terrain_elevation(self, x: float, y: float) -> float:
        dx, dy = x - self.center[0], y - self.center[1]
        return round(8 + 0.007 * hypot(dx, dy) + 1.8 * sin(x / 190) + 1.2 * cos(y / 175), 2)

    def _flood_zones(self) -> list[dict[str, Any]]:
        min_x, min_y, max_x, max_y = self.bounds
        result = []
        x = min_x
        while x <= max_x:
            y = min_y
            while y <= max_y:
                depth = self._flood_depth(x, y)
                if depth >= FLOOD_ADVISORY_DEPTH_M:
                    result.append({"id": uuid5(self.city_id, f"flood-zone:{x:.2f}:{y:.2f}"), "x": round(x, 2), "y": round(y, 2), "radius_m": FLOOD_CELL_SIZE_M * 0.68, "elevation_m": self._terrain_elevation(x, y), "depth_m": depth, "severity": self._flood_severity(depth), "susceptibility": round(self._susceptibility(x, y), 2)})
                y += FLOOD_CELL_SIZE_M
            x += FLOOD_CELL_SIZE_M
        return result

    @staticmethod
    def _flood_severity(depth: float) -> Severity:
        return "LOW" if depth < 0.12 else "MODERATE" if depth < 0.25 else "HIGH" if depth < 0.45 else "CRITICAL"

    def _incident_impact(self, incident: Incident, impact: dict[str, Any]) -> dict[str, Any]:
        if incident.incident_type == "flood":
            affected_buildings = [item for item in self.buildings if self._flood_depth(item.x, item.y) >= FLOOD_ADVISORY_DEPTH_M]
            roads = [road_id for road_id, depth in impact["road_depths"].items() if depth >= FLOOD_ADVISORY_DEPTH_M]
            utilities = [item for item in impact["affected_utilities"] if "flood" in item["hazard_types"]]
        elif incident.incident_type == "fire":
            radius = self._fire_radius(incident)
            affected_buildings = [item for item in self.buildings if hypot(item.x - incident.x, item.y - incident.y) <= radius + max(item.footprint_width_m, item.footprint_depth_m) / 2]
            roads = [edge.id for edge in self.edges.values() if self._point_segment_distance(incident.x, incident.y, self.nodes[edge.start], self.nodes[edge.end]) <= radius]
            utilities = [item for item in impact["affected_utilities"] if item["fire_exposed"] and hypot(next(u.x for u in self.utilities if u.id == item["id"]) - incident.x, next(u.y for u in self.utilities if u.id == item["id"]) - incident.y) <= radius]
        else:
            affected_buildings = [item for item in self.buildings if hypot(item.x - incident.x, item.y - incident.y) <= 100]
            roads = [edge.id for edge in self.edges.values() if self._point_segment_distance(incident.x, incident.y, self.nodes[edge.start], self.nodes[edge.end]) <= 100]
            utilities = [item for item in impact["affected_utilities"] if hypot(next((u.x for u in self.utilities if u.id == item["id"]), incident.x) - incident.x, next((u.y for u in self.utilities if u.id == item["id"]), incident.y) - incident.y) <= 100]
        if incident.incident_type == "flood":
            affected_nodes = [node.id for node in self.nodes.values() if self._flood_depth(node.x, node.y) >= FLOOD_ADVISORY_DEPTH_M]
            affected_zones = [zone["id"] for zone in self.safe_zones if self._flood_depth(zone["x"], zone["y"]) >= 0.15]
        elif incident.incident_type == "fire":
            affected_nodes = [node.id for node in self.nodes.values() if hypot(node.x - incident.x, node.y - incident.y) <= self._fire_radius(incident)]
            affected_zones = [zone["id"] for zone in self.safe_zones if hypot(zone["x"] - incident.x, zone["y"] - incident.y) <= self._fire_radius(incident)]
        else:
            affected_nodes = [node.id for node in self.nodes.values() if hypot(node.x - incident.x, node.y - incident.y) <= 100]
            affected_zones = [zone["id"] for zone in self.safe_zones if hypot(zone["x"] - incident.x, zone["y"] - incident.y) <= 100]
        district_values = sorted({self._district_name(item.x, item.y) for item in affected_buildings} | {self._district_name(self.nodes[self.edges[road].start].x, self.nodes[self.edges[road].start].y) for road in roads})
        score = len(affected_buildings) + len(roads) * 0.5 + len(utilities) * 4
        impact_level: Severity = "LOW" if score < 3 else "MODERATE" if score < 8 else "HIGH" if score < 15 else "CRITICAL"
        return {"affected_buildings": [item.id for item in affected_buildings], "affected_roads": roads, "affected_intersections": affected_nodes, "affected_utilities": utilities, "affected_districts": district_values, "affected_safe_zones": affected_zones, "impact_level": impact_level, "response_priorities": ["Protect exposed utility infrastructure"] if utilities else []}

    def _zone_unsafe(self, zone: dict[str, Any]) -> bool:
        if self._flood_depth(zone["x"], zone["y"]) >= 0.15:
            return True
        return any(
            not item.resolved
            and (
                (item.incident_type == "fire" and hypot(zone["x"] - item.x, zone["y"] - item.y) <= self._fire_radius(item))
                or (item.incident_type in {"infrastructure", "power", "water"} and hypot(zone["x"] - item.x, zone["y"] - item.y) <= 100)
            )
            for item in self.incidents.values()
        )

    def _safe_zone_snapshot(self, impact: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        values = []
        for zone in self.safe_zones:
            unsafe = self._zone_unsafe(zone)
            values.append({"id": zone["id"], "code": zone["code"], "name": zone["name"], "x": zone["x"], "y": zone["y"], "intersection_id": zone["intersection_id"], "capacity": zone["capacity"], "occupancy": zone["occupancy"], "safety_status": "unsafe" if unsafe else "available"})
        return values

    def _route_blocked(self, impact: dict[str, Any]) -> set[UUID]:
        # Advisory flood exposure remains visible in affected_road_ids, but only
        # closure-level flood depths block travel. Fire and reported incident
        # roads are included in closed_road_ids by _affected().
        return self.traffic_closed_roads | impact["closed_road_ids"]

    def _prune_evacuation_routes(self, impact: dict[str, Any]) -> None:
        blocked = self._route_blocked(impact)
        safe_zones = {zone["id"]: zone for zone in self._safe_zone_snapshot(impact)}
        for route_id, route in list(self.evacuation_routes.items()):
            safe_zone = safe_zones.get(route["safe_zone_id"])
            if safe_zone is None or safe_zone["safety_status"] != "available" or blocked.intersection(route["road_ids"]):
                self.evacuation_routes.pop(route_id, None)

    def _route_candidates(self, origin: UUID, destination: UUID, impact: dict[str, Any], limit: int = 3) -> list[Route]:
        blocked = self._route_blocked(impact)
        candidates: list[Route] = []
        variants: list[set[UUID]] = [set(blocked)]
        for _ in range(limit):
            best = None
            best_variant = None
            for variant in variants:
                route = find_route(self.nodes, self.edges, origin, destination, variant, self.traffic_congestion, "dijkstra")
                if route and (best is None or route.travel_time_s < best.travel_time_s):
                    best, best_variant = route, variant
            if best is None:
                break
            candidates.append(best)
            variants.remove(best_variant)
            for road_id in best.road_ids:
                variants.append(set(best_variant) | {road_id})
            # Remove duplicate exclusion sets while preserving deterministic order.
            variants = list({tuple(sorted(map(str, item))): item for item in variants}.values())
            if not variants:
                break
        unique: dict[tuple[UUID, ...], Route] = {}
        for route in candidates:
            unique[tuple(route.road_ids)] = route
        return sorted(unique.values(), key=lambda route: (route.travel_time_s, route.distance_m))[:limit]

    def plan_evacuation(self, origin: UUID, safe_zone_id: UUID, algorithm: str = "astar") -> dict[str, Any]:
        if origin not in self.nodes:
            raise KeyError("origin")
        zone = next((item for item in self.safe_zones if item["id"] == safe_zone_id), None)
        if zone is None:
            raise KeyError("safe_zone")
        impact = self._affected()
        zone_out = next(item for item in self._safe_zone_snapshot(impact) if item["id"] == safe_zone_id)
        if zone_out["safety_status"] != "available":
            raise ValueError("Selected safe zone is inside an active hazard or over capacity")
        if algorithm not in {"dijkstra", "astar"}:
            raise ValueError("algorithm must be dijkstra or astar")
        candidates = self._route_candidates(origin, zone["intersection_id"], impact, 3)
        if not candidates:
            return {"status": "no_safe_route", "algorithm": algorithm, "origin_intersection_id": origin, "safe_zone_id": safe_zone_id, "routes": [], "message": "No route remains after excluding closed roads and active hazard areas."}
        if algorithm == "astar":
            best = find_route(self.nodes, self.edges, origin, zone["intersection_id"], self._route_blocked(impact), self.traffic_congestion, "astar")
            routes = [best] if best else []
            routes.extend(item for item in candidates if tuple(item.road_ids) != tuple(best.road_ids))
            candidates = routes[:3]
        plans = []
        for index, route in enumerate(candidates, 1):
            route_id = uuid5(self.city_id, f"evac:{self.tick}:{origin}:{safe_zone_id}:{index}:{','.join(map(str, route.road_ids))}")
            plans.append({"id": route_id, "rank": index, "road_ids": route.road_ids, "intersection_ids": route.intersection_ids, "distance_m": round(route.distance_m, 1), "estimated_travel_time_s": round(route.travel_time_s, 1), "simulated_recommendation": True})
        if plans:
            self.evacuation_routes[plans[0]["id"]] = {**plans[0], "origin_intersection_id": origin, "safe_zone_id": safe_zone_id, "status": "PLANNED"}
        return {"status": "routes_available", "algorithm": algorithm, "origin_intersection_id": origin, "safe_zone_id": safe_zone_id, "routes": plans, "message": "Routes avoid active modeled hazards and traffic-closed roads. These are simulated planning recommendations, not certified safety instructions."}

    def dispatch(self, incident_id: UUID, unit_ids: list[UUID] | None = None) -> list[dict[str, Any]]:
        incident = self.incidents.get(incident_id)
        if incident is None:
            raise KeyError("incident")
        if incident.resolved:
            raise ValueError("Cannot dispatch to a resolved incident")
        impact = self._affected()
        requested = unit_ids or []
        if requested and any(unit_id not in self.units for unit_id in requested):
            raise KeyError("unit")
        candidates = [self.units[unit_id] for unit_id in requested] if requested else self._available_units_for(incident)
        dispatched = []
        for unit in candidates:
            if unit.status != "AVAILABLE":
                continue
            required = self._unit_type_for(incident.incident_type)
            if unit.vehicle_type not in required:
                continue
            unsafe_nodes = impact["affected_intersection_ids"]
            safe_targets = [node for node in self.nodes.values() if node.id not in unsafe_nodes]
            if not safe_targets:
                continue
            target = min(safe_targets, key=lambda node: (hypot(node.x - incident.x, node.y - incident.y), str(node.id)))
            route = find_route(self.nodes, self.edges, unit.home_node_id if unit.x == self.nodes[unit.home_node_id].x and unit.y == self.nodes[unit.home_node_id].y else self._nearest_node(unit.x, unit.y).id, target.id, self._route_blocked(impact), self.traffic_congestion, "astar")
            if route is None:
                continue
            unit.status = "DISPATCHED"
            unit.assigned_incident_id = incident.id
            unit.assigned_route = list(route.road_ids)
            unit.route_intersections = list(route.intersection_ids)
            unit.route_distance_m = route.distance_m
            unit.route_progress_m = 0.0
            unit.eta_seconds = route.travel_time_s
            incident.assigned_unit_ids.append(unit.id)
            dispatched.append(self._unit_output(unit))
        if dispatched:
            incident.status = "RESPONDING"
            self.status = "running"
        return dispatched

    @staticmethod
    def _unit_type_for(incident_type: IncidentType) -> set[str]:
        return {"fire_engine"} if incident_type == "fire" else {"ambulance", "rescue_vehicle"} if incident_type in {"flood", "infrastructure", "power", "water"} else set()

    def _available_units_for(self, incident: Incident) -> list[EmergencyUnit]:
        acceptable = self._unit_type_for(incident.incident_type)
        return [unit for unit in self.units.values() if unit.status == "AVAILABLE" and unit.vehicle_type in acceptable]

    def _nearest_node(self, x: float, y: float) -> Node:
        return min(self.nodes.values(), key=lambda node: (hypot(node.x - x, node.y - y), str(node.id)))

    def complete_unit(self, unit_id: UUID) -> EmergencyUnit:
        unit = self.units.get(unit_id)
        if unit is None:
            raise KeyError("unit")
        incident = self.incidents.get(unit.assigned_incident_id) if unit.assigned_incident_id else None
        current = self._nearest_node(unit.x, unit.y)
        route = find_route(self.nodes, self.edges, current.id, unit.home_node_id, self._route_blocked(self._affected()), self.traffic_congestion, "astar")
        if route and route.road_ids:
            unit.status = "RETURNING"
            unit.assigned_route = list(route.road_ids)
            unit.route_intersections = list(route.intersection_ids)
            unit.route_distance_m = route.distance_m
            unit.route_progress_m = 0.0
            unit.eta_seconds = route.travel_time_s
        else:
            self._release_unit(unit)
        if incident and not incident.resolved and not any(other.assigned_incident_id == incident.id for other in self.units.values()):
            incident.status = "CONTAINED" if incident.contained else "ACTIVE"
        return unit

    def _release_unit(self, unit: EmergencyUnit) -> None:
        unit.status = "AVAILABLE"
        unit.assigned_incident_id = None
        unit.assigned_route.clear()
        unit.route_intersections.clear()
        unit.route_distance_m = 0.0
        unit.route_progress_m = 0.0
        unit.eta_seconds = None
        home = self.nodes[unit.home_node_id]
        unit.x, unit.y = home.x, home.y

    def _advance_units(self, seconds: float) -> None:
        for unit in self.units.values():
            if unit.status == "ARRIVED":
                unit.status = "BUSY"
                continue
            if unit.status not in {"DISPATCHED", "EN_ROUTE", "RETURNING"} or unit.eta_seconds is None:
                continue
            returning = unit.status == "RETURNING"
            if not returning:
                unit.status = "EN_ROUTE"
            remaining_distance = max(0.0, unit.route_distance_m - unit.route_progress_m)
            distance = min(remaining_distance, remaining_distance / max(unit.eta_seconds, 1e-9) * seconds)
            unit.route_progress_m += distance
            unit.eta_seconds = max(0.0, unit.eta_seconds - seconds)
            self._position_unit(unit)
            if unit.eta_seconds <= 0:
                if returning:
                    self._release_unit(unit)
                else:
                    unit.status = "ARRIVED"
                    incident = self.incidents.get(unit.assigned_incident_id) if unit.assigned_incident_id else None
                    if incident and not incident.resolved:
                        incident.status = "RESPONDING"

    def _position_unit(self, unit: EmergencyUnit) -> None:
        if not unit.assigned_route:
            return
        remaining = unit.route_progress_m
        for index, road_id in enumerate(unit.assigned_route):
            edge = self.edges[road_id]
            if remaining <= edge.length_m:
                first = self.nodes[unit.route_intersections[index]]
                second = self.nodes[unit.route_intersections[index + 1]]
                start, end = (first, second) if first.id == edge.start else (second, first)
                ratio = min(1, remaining / edge.length_m)
                unit.x = start.x + (end.x - start.x) * ratio
                unit.y = start.y + (end.y - start.y) * ratio
                return
            remaining -= edge.length_m
        last = self.nodes[unit.route_intersections[-1]]
        unit.x, unit.y = last.x, last.y

    def _unit_output(self, unit: EmergencyUnit) -> dict[str, Any]:
        return {"id": unit.id, "code": unit.code, "vehicle_type": unit.vehicle_type, "home_location": {"x": self.nodes[unit.home_node_id].x, "y": self.nodes[unit.home_node_id].y, "intersection_id": unit.home_node_id}, "x": unit.x, "y": unit.y, "status": unit.status, "assigned_incident_id": unit.assigned_incident_id, "assigned_route_road_ids": unit.assigned_route, "route_intersection_ids": unit.route_intersections, "estimated_arrival_seconds": round(unit.eta_seconds, 1) if unit.eta_seconds is not None else None, "available": unit.status == "AVAILABLE"}

    def _record_history(self) -> None:
        impact = self._affected()
        self.history.append({"elapsed_seconds": round(self.elapsed_seconds, 1), "active_incidents": sum(item.status != "RESOLVED" for item in self.incidents.values()), "resolved_incidents": sum(item.status == "RESOLVED" for item in self.incidents.values()), "flooded_roads": len(impact["affected_road_ids"]), "affected_buildings": len(impact["affected_building_ids"]), "severity_counts": {severity: sum(item.severity == severity and item.status != "RESOLVED" for item in self.incidents.values()) for severity in SEVERITIES}})
        self.history = self.history[-120:]

    def advance(self, elapsed_seconds: float) -> None:
        if self.status != "running" or elapsed_seconds <= 0:
            return
        seconds = elapsed_seconds * self.simulation_speed
        self.elapsed_seconds += seconds
        self.rain_elapsed_seconds += seconds
        self.tick += 1
        for incident in self.incidents.values():
            if incident.incident_type == "fire" and not incident.resolved and not incident.contained:
                incident.elapsed_seconds += seconds
                if incident.duration_seconds is not None and incident.elapsed_seconds >= incident.duration_seconds:
                    incident.contained = True
                    incident.status = "CONTAINED"
        self._advance_units(seconds)
        impact = self._affected()
        self._prune_evacuation_routes(impact)
        flood = self._active_flood()
        if flood:
            depths = [zone["depth_m"] for zone in impact["zones"]]
            max_depth = max(depths, default=0.0)
            flood.severity = self._flood_severity(max_depth)
            flood.affected_districts = impact["affected_districts"]
            if self.rain_elapsed_seconds >= self.rainfall_duration_h * 3600 and max_depth < FLOOD_ADVISORY_DEPTH_M:
                flood.status = "RESOLVED"
                flood.resolved = True
            else:
                flood.status = "ACTIVE"
        for incident in impact["fire_incidents"]:
            incident.affected_districts = self._incident_impact(incident, impact)["affected_districts"]
        self._record_history()

    def snapshot(self) -> dict[str, Any]:
        impact = self._affected()
        self._prune_evacuation_routes(impact)
        incidents = []
        for incident in sorted(self.incidents.values(), key=lambda item: (item.status == "RESOLVED", -SEVERITY_SCORE[item.severity], str(item.id))):
            details = self._incident_impact(incident, impact)
            incidents.append({"id": incident.id, "incident_type": incident.incident_type, "title": incident.title, "description": incident.description, "x": incident.x, "y": incident.y, "related_building_id": incident.related_building_id, "related_road_id": incident.related_road_id, "related_utility_id": incident.related_utility_id, "severity": incident.severity, "status": incident.status, "elapsed_seconds": round(incident.elapsed_seconds, 1), "duration_seconds": incident.duration_seconds, "affected_districts": details["affected_districts"], "affected_building_ids": details["affected_buildings"], "affected_road_ids": details["affected_roads"], "affected_intersection_ids": details["affected_intersections"], "affected_utility_ids": [item["id"] for item in details["affected_utilities"]], "affected_safe_zone_ids": details["affected_safe_zones"], "assigned_unit_ids": list(incident.assigned_unit_ids), "impact_level": details["impact_level"], "response_priorities": details["response_priorities"], "hazard_radius_m": self._fire_radius(incident) if incident.incident_type == "fire" else None, "contained": incident.contained, "resolved": incident.resolved})
        active = [item for item in incidents if item["status"] != "RESOLVED"]
        severity_counts = {severity: sum(item["severity"] == severity for item in active) for severity in SEVERITIES}
        type_counts = {kind: sum(item["incident_type"] == kind and item["status"] != "RESOLVED" for item in incidents) for kind in ("flood", "fire", "infrastructure", "power", "water")}
        units = [self._unit_output(unit) for unit in self.units.values()]
        return {
            "city_id": self.city_id, "status": self.status, "simulation_speed": self.simulation_speed, "scenario": self.scenario,
            "rainfall_intensity_mm_h": round(self.rainfall_intensity_mm_h, 1), "rainfall_duration_h": self.rainfall_duration_h,
            "rainfall_elapsed_h": round(min(self.rain_elapsed_seconds / 3600, self.rainfall_duration_h), 6), "rainfall_active": self.rain_elapsed_seconds < self.rainfall_duration_h * 3600 and self.status == "running" and self.rainfall_intensity_mm_h > 0,
            "tick": self.tick, "elapsed_seconds": round(self.elapsed_seconds, 1), "incidents": incidents, "active_incidents": len(active),
            "total_incidents": len(incidents), "incidents_by_type": type_counts, "incidents_by_severity": severity_counts,
            "flood_alerts": sum(item["incident_type"] == "flood" and item["status"] != "RESOLVED" and item["severity"] in {"HIGH", "CRITICAL"} for item in incidents),
            "fire_alerts": sum(item["incident_type"] == "fire" and item["status"] != "RESOLVED" for item in incidents),
            "affected_building_count": len(impact["affected_building_ids"]), "affected_road_count": len(impact["affected_road_ids"]),
            "affected_intersection_count": len(impact["affected_intersection_ids"]), "affected_utility_count": len(impact["affected_utilities"]),
            "affected_districts": impact["affected_districts"], "affected_utilities": impact["affected_utilities"],
            "closed_road_ids": sorted(impact["closed_road_ids"] | self.traffic_closed_roads, key=str), "hazard_road_ids": sorted(impact["affected_road_ids"], key=str),
            "flood_zones": impact["zones"], "safe_zones": self._safe_zone_snapshot(impact), "emergency_units": units,
            "dispatched_units": sum(not item["available"] for item in units), "available_units": sum(item["available"] for item in units),
            "active_evacuation_routes": [route for route in self.evacuation_routes.values()], "history": list(self.history),
            "impact_level": self._overall_impact(impact), "model_note": "Synthetic educational model. Terrain, flood depth, fire propagation, fleet, safe-zone capacity, and road hazard assumptions are illustrative and are not certified emergency guidance.",
        }

    def _overall_impact(self, impact: dict[str, Any]) -> Severity:
        score = len(impact["affected_building_ids"]) + len(impact["affected_road_ids"]) * 0.5 + len(impact["affected_utilities"]) * 4
        if any(incident.severity == "CRITICAL" and not incident.resolved for incident in self.incidents.values()):
            return "CRITICAL"
        return "LOW" if score < 3 else "MODERATE" if score < 8 else "HIGH" if score < 15 else "CRITICAL"

    def statistics(self) -> dict[str, Any]:
        snapshot = self.snapshot()
        return {key: snapshot[key] for key in ("city_id", "status", "scenario", "active_incidents", "total_incidents", "incidents_by_type", "incidents_by_severity", "flood_alerts", "fire_alerts", "affected_building_count", "affected_road_count", "affected_intersection_count", "affected_utility_count", "affected_districts", "available_units", "dispatched_units", "active_evacuation_routes", "impact_level", "history")}
