from uuid import UUID

from fastapi.testclient import TestClient

from app.api.dependencies import get_db
from app.disasters.engine import BuildingRecord, DisasterEngine, UtilityRecord
from app.main import app
from app.traffic.routing import Edge, Node


def make_engine(city_id: UUID) -> DisasterEngine:
    node_ids = [UUID(int=800 + i) for i in range(6)]
    coords = [(0, 0), (100, 0), (200, 0), (0, 100), (100, 100), (200, 100)]
    nodes = {node_id: Node(node_id, *coords[index]) for index, node_id in enumerate(node_ids)}
    specs = [(0, 1), (1, 2), (0, 3), (3, 4), (4, 5), (5, 2), (1, 4), (3, 1)]
    edges = {}
    for index, (start, end) in enumerate(specs):
        edge_id = UUID(int=900 + index)
        distance = ((coords[start][0] - coords[end][0]) ** 2 + (coords[start][1] - coords[end][1]) ** 2) ** 0.5
        edges[edge_id] = Edge(edge_id, f"R-{index:02}", node_ids[start], node_ids[end], distance, 40, 2)
    buildings = [BuildingRecord(UUID(int=950), "B001", "Clinic", "hospital", 100, 0, 32, 28)]
    utilities = [UtilityRecord(UUID(int=970), "U001", "Power substation", "substation", 0, 0, "operational")]
    return DisasterEngine(city_id, (100, 50), nodes, edges, buildings, utilities)


def test_disaster_api_validates_scenarios_incidents_routing_and_dispatch(monkeypatch):
    city_id = UUID(int=1000)
    engine = make_engine(city_id)
    monkeypatch.setattr("app.api.routes.disasters.engine_for_city", lambda _session, requested: engine if requested == city_id else None)
    monkeypatch.setattr("app.disasters.service.current_traffic_conditions", lambda _city_id: (set(), {}))
    app.dependency_overrides[get_db] = lambda: object()
    try:
        with TestClient(app) as client:
            base = f"/api/v1/cities/{city_id}/disasters"
            initial = client.get(base)
            assert initial.status_code == 200, initial.text
            assert len(initial.json()["safe_zones"]) == 3
            assert len(client.get(f"{base}/emergency-units").json()) == 6
            assert client.get(f"{base}/statistics").status_code == 200
            assert client.get(f"{base}/zones").status_code == 200
            assert client.get(f"{base}/simulation").status_code == 200
            assert client.patch(f"{base}/simulation/config", json={"rainfall_intensity_mm_h": 500}).status_code == 422
            started = client.post(f"{base}/simulation/start", json={"scenario": "heavy", "rainfall_intensity_mm_h": 80, "rainfall_duration_h": 2, "simulation_speed": 2})
            assert started.status_code == 200 and started.json()["status"] == "running"
            flood = client.post(f"{base}/flood", json={"scenario": "extreme"})
            assert flood.status_code == 201, flood.text
            flood_duplicate = client.post(f"{base}/flood", json={"scenario": "extreme"})
            assert flood_duplicate.json()["incident"]["id"] == flood.json()["incident"]["id"]
            building_id = str(UUID(int=950))
            safe_zone = next(zone for zone in flood.json()["snapshot"]["safe_zones"] if zone["safety_status"] == "available")
            route = client.post(f"{base}/evacuation/routes", json={"origin_intersection_id": str(UUID(int=800)), "safe_zone_id": safe_zone["id"], "algorithm": "dijkstra"})
            assert route.status_code == 200, route.text
            assert route.json()["status"] in {"routes_available", "no_safe_route"}
            general = client.post(f"{base}/incidents", json={"incident_type": "power", "title": "Substation alarm", "description": "Model report", "x": 0, "y": 0, "severity": "HIGH", "related_utility_id": str(UUID(int=970))})
            assert general.status_code == 201, general.text
            incident_id = general.json()["incident"]["id"]
            assert general.json()["incident"]["related_utility_id"] == str(UUID(int=970))
            assert general.json()["incident"]["affected_utility_ids"] == [str(UUID(int=970))]
            dispatch = client.post(f"{base}/emergency-units/dispatch", json={"incident_id": incident_id})
            assert dispatch.status_code == 200, dispatch.text
            assert dispatch.json()["dispatched"]
            unit_id = dispatch.json()["dispatched"][0]["id"]
            fire = client.post(f"{base}/fire", json={"building_id": building_id, "severity": "CRITICAL", "duration_minutes": 20})
            assert fire.status_code == 201, fire.text
            assert fire.json()["incident"]["incident_type"] == "fire"
            assert client.post(f"{base}/fire", json={"building_id": str(UUID(int=951)), "severity": "LOW"}).status_code == 404
            filtered = client.get(f"{base}/incidents?incident_type=power&severity=HIGH")
            assert filtered.status_code == 200 and len(filtered.json()) == 1
            status = client.post(f"{base}/incidents/{incident_id}/status", json={"status": "CONTAINED"})
            assert status.status_code == 200 and status.json()["incident"]["status"] == "CONTAINED"
            engine.advance(100_000)
            completed = client.post(f"{base}/emergency-units/{unit_id}/complete")
            assert completed.status_code == 200, completed.text
            assert completed.json()["unit"]["status"] in {"RETURNING", "AVAILABLE"}
            paused = client.post(f"{base}/simulation/pause")
            assert paused.json()["status"] == "paused"
            assert client.post(f"{base}/simulation/resume").json()["status"] == "running"
            assert client.post(f"{base}/simulation/stop").json()["status"] == "stopped"
            assert client.get(f"/api/v1/cities/{UUID(int=1001)}/disasters").status_code == 404
            assert client.post(f"{base}/evacuation/routes", json={"origin_intersection_id": str(UUID(int=9999)), "safe_zone_id": safe_zone["id"]}).status_code == 404
            assert client.post(f"{base}/emergency-units/dispatch", json={"incident_id": str(UUID(int=9999))}).status_code == 404
    finally:
        app.dependency_overrides.pop(get_db, None)
