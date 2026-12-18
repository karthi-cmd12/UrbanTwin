from uuid import UUID

from fastapi.testclient import TestClient

from app.api.dependencies import get_db
from app.main import app
from app.water.engine import WaterAsset, WaterEngine


def test_water_endpoints_return_valid_city_network_and_simulation_actions(monkeypatch):
    city_id = UUID(int=990)
    engine = WaterEngine(city_id, (450, 360), [
        WaterAsset(UUID(int=994), "U004", "Treatment Works", "water_treatment", 820, 615, "operational", 900, ("S-U004",)),
        WaterAsset(UUID(int=995), "U005", "Reservoir", "reservoir", 110, 100, "operational", 1200, ("S-U005",)),
        WaterAsset(UUID(int=996), "U006", "Pump Station", "pump_station", 130, 120, "operational", 820, ("S-U006",)),
    ])
    monkeypatch.setattr("app.api.routes.water.engine_for_city", lambda _session, requested: engine if requested == city_id else None)
    app.dependency_overrides[get_db] = lambda: object()
    try:
        with TestClient(app) as client:
            base = f"/api/v1/cities/{city_id}/water"
            response = client.get(base)
            assert response.status_code == 200, response.text
            body = response.json()
            assert body["city_id"] == str(city_id)
            assert {asset["code"] for asset in body["assets"]} == {"U004", "U005", "U006"}
            assert len(client.get(f"{base}/assets").json()) == 3
            assert len(client.get(f"{base}/pipelines").json()) == 8
            assert client.get(f"{base}/statistics").status_code == 200
            assert client.get(f"{base}/simulation").status_code == 200
            assert client.patch(f"{base}/simulation/config", json={"supply_factor": 4}).status_code == 422
            started = client.post(f"{base}/simulation/start", json={"demand_intensity": 1.1, "simulation_speed": 2})
            assert started.status_code == 200 and started.json()["status"] == "running"
            optimization = client.post(f"{base}/optimization")
            assert optimization.status_code == 200 and optimization.json()["recommendation_only"] is True
            pipeline_id = next(pipe["id"] for pipe in body["pipelines"] if pipe["code"] == "P-W03")
            leak = client.post(f"{base}/pipelines/{pipeline_id}/leak", json={"severity": "high"})
            assert leak.status_code == 200 and leak.json()["alert"]["pipeline_code"] == "P-W03"
            isolated = client.post(f"{base}/pipelines/{pipeline_id}/isolate")
            assert isolated.status_code == 200
            assert isolated.json()["impact"]["distributed_after_m3h"] >= 0
            repaired = client.post(f"{base}/pipelines/{pipeline_id}/repair")
            assert repaired.status_code == 200
            asset_id = body["assets"][0]["id"]
            failed = client.post(f"{base}/assets/{asset_id}/failure")
            assert failed.status_code == 200 and failed.json()["snapshot"]["assets"][0]["operational_status"] == "failed"
            restored = client.post(f"{base}/assets/{asset_id}/restore")
            assert restored.status_code == 200 and restored.json()["assets"][0]["operational_status"] == "operational"
            assert client.post(f"{base}/grid/interruption").json()["grid_interrupted"] is True
            assert client.post(f"{base}/grid/restore").json()["grid_interrupted"] is False
            assert client.post(f"{base}/simulation/pause").json()["status"] == "paused"
            assert client.post(f"{base}/simulation/resume").json()["status"] == "running"
            assert client.post(f"{base}/simulation/stop").json()["status"] == "stopped"
            assert client.get(f"/api/v1/cities/{UUID(int=991)}/water").status_code == 404
            assert client.post(f"{base}/pipelines/{UUID(int=992)}/isolate").status_code == 404
    finally:
        app.dependency_overrides.pop(get_db, None)
