from math import hypot
from uuid import UUID

import pytest

from app.disasters.engine import BuildingRecord, DisasterEngine, UtilityRecord
from app.schemas.disaster import DisasterSnapshotOut
from app.traffic.routing import Edge, Node

CITY_ID = UUID(int=700)
NODE_IDS = [UUID(int=100 + index) for index in range(6)]
ROAD_SPECS = [(0, 1), (1, 2), (0, 3), (3, 4), (4, 5), (5, 2), (1, 4), (3, 1)]
BUILDINGS = [
    BuildingRecord(UUID(int=201), "B001", "North Homes", "residential", 0, 0, 30, 25),
    BuildingRecord(UUID(int=202), "B002", "Central Clinic", "hospital", 100, 0, 34, 28),
    BuildingRecord(UUID(int=203), "B003", "East School", "educational", 200, 100, 42, 36),
]
UTILITIES = [
    UtilityRecord(UUID(int=301), "U001", "Substation", "substation", 200, 100, "operational"),
    UtilityRecord(UUID(int=302), "U004", "Treatment Works", "water_treatment", 0, 0, "operational"),
]


def make_engine() -> DisasterEngine:
    coords = [(0, 0), (100, 0), (200, 0), (0, 100), (100, 100), (200, 100)]
    nodes = {node_id: Node(node_id, *coords[index]) for index, node_id in enumerate(NODE_IDS)}
    edges = {}
    for index, (start, end) in enumerate(ROAD_SPECS):
        edge_id = UUID(int=401 + index)
        length = ((coords[start][0] - coords[end][0]) ** 2 + (coords[start][1] - coords[end][1]) ** 2) ** 0.5
        edges[edge_id] = Edge(edge_id, f"R-{index:02d}", NODE_IDS[start], NODE_IDS[end], length, 40, 2)
    return DisasterEngine(CITY_ID, (100, 50), nodes, edges, BUILDINGS, UTILITIES)


def test_initial_snapshot_is_empty_deterministic_and_schema_valid():
    first, second = make_engine(), make_engine()
    snapshot = DisasterSnapshotOut.model_validate(first.snapshot())
    assert snapshot.status == "stopped"
    assert snapshot.total_incidents == 0
    assert snapshot.flood_zones == []
    assert len(snapshot.safe_zones) == 3
    assert len(snapshot.emergency_units) == 6
    assert [unit.id for unit in snapshot.emergency_units] == [unit["id"] for unit in second.snapshot()["emergency_units"]]
    assert all(unit.available for unit in snapshot.emergency_units)


def test_flood_scenario_progression_severity_buildings_roads_and_recession():
    engine = make_engine()
    incident = engine.create_flood("extreme", 150, 4)
    assert incident.incident_type == "flood"
    assert engine.snapshot()["flood_zones"] == []
    engine.advance(10_800)
    peak = DisasterSnapshotOut.model_validate(engine.snapshot())
    assert peak.rainfall_elapsed_h == pytest.approx(3)
    assert peak.flood_zones
    assert peak.affected_building_count > 0
    assert peak.affected_road_count > 0
    assert peak.incidents[0].severity in {"MODERATE", "HIGH", "CRITICAL"}
    engine.advance(120_000)
    receded = DisasterSnapshotOut.model_validate(engine.snapshot())
    assert len(receded.flood_zones) < len(peak.flood_zones)
    assert receded.incidents[0].status == "RESOLVED"


def test_live_flood_configuration_generates_advisories_after_modeled_accumulation():
    engine = make_engine()
    engine.start("moderate", rainfall_intensity_mm_h=200, rainfall_duration_h=0.1, simulation_speed=1)

    engine.advance(5)
    engine.advance(5)
    early = engine.snapshot()
    assert early["rainfall_elapsed_h"] == pytest.approx(10 / 3600, abs=1e-6)
    assert early["rainfall_active"] is True
    assert early["tick"] == 2
    assert early["flood_zones"] == []
    assert early["affected_building_count"] == 0
    assert early["affected_road_count"] == 0
    assert early["flood_alerts"] == 0

    # The same rainfall reaches the 5 mm advisory threshold after four simulated minutes.
    engine.advance(230)
    advisory = DisasterSnapshotOut.model_validate(engine.snapshot())
    assert advisory.rainfall_elapsed_h == pytest.approx(240 / 3600, abs=1e-6)
    assert advisory.flood_zones
    assert advisory.affected_building_count > 0
    assert advisory.affected_road_count > 0
    assert all(zone.depth_m >= 0.005 for zone in advisory.flood_zones)
    assert advisory.closed_road_ids == []
    assert advisory.flood_alerts == 0  # Alerts are reserved for HIGH/CRITICAL incidents.


def test_flood_rainfall_progress_scales_with_simulation_speed():
    engine = make_engine()
    engine.start("heavy", rainfall_intensity_mm_h=80, rainfall_duration_h=2, simulation_speed=4)
    engine.advance(15)
    assert engine.snapshot()["rainfall_elapsed_h"] == pytest.approx(60 / 3600, abs=1e-6)


def test_flood_configuration_validation_and_determinism():
    first, second = make_engine(), make_engine()
    for engine in (first, second):
        engine.create_flood("heavy")
        engine.advance(1800)
    assert first.snapshot()["flood_zones"] == second.snapshot()["flood_zones"]
    with pytest.raises(ValueError, match="scenario"):
        first.create_flood("monsoon")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="rainfall_intensity"):
        first.configure(rainfall_intensity_mm_h=201)


def test_fire_creation_progression_hazard_exposure_containment_and_resolution():
    engine = make_engine()
    incident = engine.create_fire(BUILDINGS[0].id, "HIGH", duration_minutes=2)
    initial = engine.snapshot()
    assert initial["status"] == "running"
    assert initial["incidents"][0]["hazard_radius_m"] == pytest.approx(78)
    assert BUILDINGS[0].id in initial["incidents"][0]["affected_building_ids"]
    assert initial["incidents"][0]["affected_road_ids"]
    assert initial["affected_utility_count"] > 0
    engine.advance(60)
    progressed = engine.snapshot()["incidents"][0]
    assert progressed["hazard_radius_m"] > initial["incidents"][0]["hazard_radius_m"]
    engine.advance(60)
    contained = engine.snapshot()["incidents"][0]
    assert contained["status"] == "CONTAINED"
    assert contained["contained"] is True
    engine.update_incident_status(incident.id, "RESOLVED")
    resolved = DisasterSnapshotOut.model_validate(engine.snapshot())
    assert resolved.incidents[0].hazard_radius_m == 0
    assert resolved.incidents[0].status == "RESOLVED"


def test_fire_validation_and_active_duplicate_prevention():
    engine = make_engine()
    first = engine.create_fire(BUILDINGS[1].id, "MODERATE", 12)
    duplicate = engine.create_fire(BUILDINGS[1].id, "CRITICAL", 60)
    assert first.id == duplicate.id
    with pytest.raises(KeyError):
        engine.create_fire(UUID(int=9999), "LOW")
    with pytest.raises(ValueError):
        engine.create_fire(BUILDINGS[1].id, "INVALID")  # type: ignore[arg-type]


@pytest.mark.parametrize("algorithm", ["dijkstra", "astar"])
def test_evacuation_routes_follow_graph_and_support_both_algorithms(algorithm: str):
    engine = make_engine()
    safe_zone = next(item for item in engine.safe_zones if item["intersection_id"] != NODE_IDS[0])
    result = engine.plan_evacuation(NODE_IDS[0], safe_zone["id"], algorithm)
    assert result["status"] == "routes_available"
    assert result["routes"]
    route = result["routes"][0]
    assert route["intersection_ids"][0] == NODE_IDS[0]
    assert route["intersection_ids"][-1] == safe_zone["intersection_id"]
    assert all(road in engine.edges for road in route["road_ids"])
    assert result["message"].find("not certified") >= 0
    assert engine.snapshot()["active_evacuation_routes"]


def test_evacuation_avoids_traffic_closures_and_flood_hazards_and_reports_no_route():
    engine = make_engine()
    safe_zone = next(item for item in engine.safe_zones if item["intersection_id"] == NODE_IDS[2])
    direct = next(road for road, edge in engine.edges.items() if edge.start == NODE_IDS[0] and edge.end == NODE_IDS[1])
    engine.set_traffic_conditions({direct}, {})
    result = engine.plan_evacuation(NODE_IDS[0], safe_zone["id"], "dijkstra")
    assert result["status"] == "routes_available"
    assert all(direct not in route["road_ids"] for route in result["routes"])
    engine.set_traffic_conditions(set(engine.edges), {})
    no_route = engine.plan_evacuation(NODE_IDS[0], safe_zone["id"], "astar")
    assert no_route["status"] == "no_safe_route"
    assert no_route["routes"] == []
    engine.set_traffic_conditions({direct}, {})
    engine.create_flood("extreme", 100, 4)
    engine.advance(7200)
    closed_by_flood = engine._affected()["closed_road_ids"]
    if closed_by_flood:
        route_result = engine.plan_evacuation(NODE_IDS[0], safe_zone["id"], "astar")
        assert all(not set(route["road_ids"]).intersection(closed_by_flood) for route in route_result["routes"])


def test_advisory_flood_roads_remain_routable_and_advisory_data_is_preserved():
    engine = make_engine()
    engine.create_flood("moderate", intensity=200, duration=0.1)
    engine.advance(240)
    impact = engine._affected()
    advisory_roads = impact["affected_road_ids"]

    assert advisory_roads
    assert impact["closed_road_ids"] == set()
    assert advisory_roads.issubset(engine.snapshot()["hazard_road_ids"])
    zone = next(item for item in engine.safe_zones if item["intersection_id"] != NODE_IDS[0])
    result = engine.plan_evacuation(NODE_IDS[0], zone["id"], "astar")
    assert result["status"] == "routes_available"
    assert result["routes"]
    assert all(not set(route["road_ids"]).intersection(impact["closed_road_ids"]) for route in result["routes"])


def test_flood_road_at_closure_threshold_is_excluded_but_alternate_route_remains(monkeypatch):
    engine = make_engine()
    direct = next(road for road, edge in engine.edges.items() if edge.start == NODE_IDS[0] and edge.end == NODE_IDS[1])
    edge = engine.edges[direct]
    start, end = engine.nodes[edge.start], engine.nodes[edge.end]
    midpoint = ((start.x + end.x) / 2, (start.y + end.y) / 2)
    monkeypatch.setattr(engine, "_flood_depth", lambda x, y: 0.3 if (x, y) == midpoint else 0.0)
    impact = engine._affected()

    assert direct in impact["closed_road_ids"]
    assert direct in engine._route_blocked(impact)
    target = next(item for item in engine.safe_zones if item["intersection_id"] == NODE_IDS[1])
    result = engine.plan_evacuation(NODE_IDS[0], target["id"], "dijkstra")
    assert result["status"] == "routes_available"
    assert all(direct not in route["road_ids"] for route in result["routes"])


def test_fire_and_reported_infrastructure_roads_remain_route_blocked():
    fire_engine = make_engine()
    fire_engine.create_fire(BUILDINGS[0].id, "LOW")
    fire_impact = fire_engine._affected()
    fire_roads = fire_impact["closed_road_ids"]
    assert fire_roads
    assert fire_roads.issubset(fire_engine._route_blocked(fire_impact))

    incident_engine = make_engine()
    incident_engine.create_incident("infrastructure", "Road inspection", "Reported road hazard", 50, 0, "HIGH")
    incident_impact = incident_engine._affected()
    incident_roads = incident_impact["closed_road_ids"]
    assert incident_roads
    assert incident_roads.issubset(incident_engine._route_blocked(incident_impact))


def test_traffic_closed_roads_remain_route_blocked():
    engine = make_engine()
    closed = next(iter(engine.edges))
    engine.set_traffic_conditions({closed}, {})
    assert closed in engine._route_blocked(engine._affected())


def test_no_safe_route_when_all_paths_are_genuinely_closed(monkeypatch):
    engine = make_engine()
    midpoints = set()
    for edge in engine.edges.values():
        start, end = engine.nodes[edge.start], engine.nodes[edge.end]
        midpoints.add(((start.x + end.x) / 2, (start.y + end.y) / 2))

    def depth(x, y):
        return 0.3 if (x, y) in midpoints else 0.0

    monkeypatch.setattr(engine, "_flood_depth", depth)
    impact = engine._affected()
    assert impact["closed_road_ids"] == set(engine.edges)
    safe_zone = next(item for item in engine.safe_zones if item["intersection_id"] != NODE_IDS[0])
    result = engine.plan_evacuation(NODE_IDS[0], safe_zone["id"], "astar")
    assert result["status"] == "no_safe_route"
    assert result["routes"] == []


def test_unsafe_safe_zone_and_unknown_routing_identifiers_are_rejected():
    engine = make_engine()
    zone = engine.safe_zones[0]
    engine.create_fire(next(building.id for building in BUILDINGS if hypot(building.x - zone["x"], building.y - zone["y"]) < 1), "CRITICAL")
    with pytest.raises(ValueError, match="safe zone"):
        engine.plan_evacuation(NODE_IDS[0], zone["id"])
    with pytest.raises(KeyError):
        engine.plan_evacuation(UUID(int=999), zone["id"])
    with pytest.raises(KeyError):
        engine.plan_evacuation(NODE_IDS[0], UUID(int=999))


def test_evacuation_routing_avoids_active_fire_hazard_roads():
    engine = make_engine()
    fire = engine.create_fire(BUILDINGS[1].id, "MODERATE", 30)
    impact = engine._affected()
    safe_zone = next(zone for zone in engine.safe_zones if not engine._zone_unsafe(zone))
    route_result = engine.plan_evacuation(NODE_IDS[0], safe_zone["id"], "astar")
    blocked_by_fire = {road_id for road_id in impact["affected_road_ids"] if any(item.id == fire.id for item in impact["fire_incidents"])}
    assert route_result["status"] == "routes_available"
    assert all(not set(route["road_ids"]).intersection(blocked_by_fire) for route in route_result["routes"])


def test_emergency_dispatch_arrival_completion_return_and_release():
    engine = make_engine()
    incident = engine.create_incident("infrastructure", "Bridge inspection", "Model test", 100, 50, "HIGH")
    dispatched = engine.dispatch(incident.id)
    assert dispatched
    assert dispatched[0]["vehicle_type"] in {"ambulance", "rescue_vehicle"}
    unit = engine.units[dispatched[0]["id"]]
    assert unit.assigned_incident_id == incident.id
    assert unit.status == "DISPATCHED"
    assert all(road not in engine._route_blocked(engine._affected()) for road in unit.assigned_route)
    engine.advance(100_000)
    assert unit.status == "ARRIVED"
    assert engine.incidents[incident.id].status == "RESPONDING"
    engine.advance(1)
    assert unit.status == "BUSY"
    engine.complete_unit(unit.id)
    assert unit.status in {"RETURNING", "AVAILABLE"}
    if unit.status == "RETURNING":
        engine.advance(100_000)
    assert unit.status == "AVAILABLE"
    assert unit.assigned_incident_id is None


def test_fire_dispatch_only_assigns_fire_engine_and_resolution_releases_unit():
    engine = make_engine()
    incident = engine.create_fire(BUILDINGS[0].id, "LOW", 20)
    requested = next(unit for unit in engine.units.values() if unit.vehicle_type == "ambulance")
    assert engine.dispatch(incident.id, [requested.id]) == []
    assert requested.status == "AVAILABLE"
    fire_units = engine.dispatch(incident.id)
    assert all(unit["vehicle_type"] == "fire_engine" for unit in fire_units)
    if fire_units:
        unit = engine.units[fire_units[0]["id"]]
        engine.update_incident_status(incident.id, "RESOLVED")
        assert unit.status == "AVAILABLE"
        assert unit.assigned_incident_id is None


def test_incidents_status_transitions_and_duplicate_prevention():
    engine = make_engine()
    first = engine.create_incident("power", "Substation alarm", "Reported condition", 200, 100, "HIGH")
    second = engine.create_incident("power", "Duplicate alert", "Same condition", 200, 100, "LOW")
    assert first.id == second.id
    assert UUID(int=301) in engine.snapshot()["incidents"][0]["affected_utility_ids"]
    assert engine.snapshot()["affected_utility_count"] > 0
    assert engine.update_incident_status(first.id, "CONTAINED").contained
    assert engine.update_incident_status(first.id, "RESOLVED").resolved
    assert engine.snapshot()["active_incidents"] == 0
