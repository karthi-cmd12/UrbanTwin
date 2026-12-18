from uuid import UUID

from fastapi.testclient import TestClient

from app.api.dependencies import get_db
from app.main import app
from app.traffic.engine import TrafficEngine
from app.traffic.routing import Edge, Node


def test_traffic_endpoints_use_city_graph_and_return_valid_state(monkeypatch):
    city_id = UUID(int=900)
    a, b, c = UUID(int=1), UUID(int=2), UUID(int=3)
    e1, e2, e3 = UUID(int=11), UUID(int=12), UUID(int=13)
    nodes = {a: Node(a, 0, 0, True), b: Node(b, 100, 0), c: Node(c, 200, 0)}
    edges = {e1: Edge(e1, "R1", a, b, 100, 36, 2), e2: Edge(e2, "R2", b, c, 100, 36, 2), e3: Edge(e3, "R3", a, c, 260, 36, 1)}
    engine = TrafficEngine(city_id, nodes, edges)
    monkeypatch.setattr("app.api.routes.traffic.engine_for_city", lambda session, requested: engine if requested == city_id else None)
    app.dependency_overrides[get_db] = lambda: object()
    try:
        with TestClient(app) as client:
            base = f"/api/v1/cities/{city_id}/traffic"
            response = client.post(f"{base}/simulation/start", json={"density": 0.8, "simulation_speed": 2, "seed": 5})
            assert response.status_code == 200
            payload = response.json()
            assert payload["status"] == "running"
            assert payload["total_vehicles"] > 0
            assert len(payload["roads"]) == 3
            assert len({vehicle["id"] for vehicle in payload["vehicles"]}) == payload["total_vehicles"]
            route = client.post(f"{base}/routes", json={"origin_intersection_id": str(a), "destination_intersection_id": str(c), "algorithm": "astar"})
            assert route.status_code == 200
            assert route.json()["optimized"]["road_ids"]
            close = client.post(f"{base}/roads/{e1}/close")
            assert close.status_code == 200
            assert str(e1) in close.json()["snapshot"]["closed_road_ids"]
            optimized = client.post(f"{base}/routes", json={"origin_intersection_id": str(a), "destination_intersection_id": str(c), "algorithm": "dijkstra"})
            assert str(e1) not in optimized.json()["optimized"]["road_ids"]
            vehicles = client.get(f"{base}/vehicles")
            assert vehicles.status_code == 200 and isinstance(vehicles.json(), list)
            stopped = client.post(f"{base}/simulation/stop")
            assert stopped.json()["status"] == "stopped"
    finally:
        app.dependency_overrides.pop(get_db, None)
