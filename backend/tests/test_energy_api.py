from uuid import UUID

from fastapi.testclient import TestClient

from app.api.dependencies import get_db
from app.energy.engine import EnergyEngine, GridAsset
from app.main import app


def test_energy_api_simulation_optimization_and_failure(monkeypatch):
    city_id = UUID(int=80)
    source, transformer_a, transformer_b = UUID(int=1), UUID(int=2), UUID(int=3)
    engine = EnergyEngine(city_id, (450, 360), [
        GridAsset(source, "U001", "Source", "substation", 820, 615, "operational", 10_000, 11),
        GridAsset(transformer_a, "U002", "Central Transformer", "transformer", 485, 355, "operational", 4_700, 0.415),
        GridAsset(transformer_b, "U003", "West Transformer", "transformer", 75, 365, "operational", 3_600, 0.415),
    ])
    monkeypatch.setattr("app.api.routes.energy.engine_for_city", lambda session, requested: engine if requested == city_id else None)
    app.dependency_overrides[get_db] = lambda: object()
    try:
        with TestClient(app) as client:
            path = f"/api/v1/cities/{city_id}/energy"
            response = client.post(f"{path}/simulation/start", json={"demand_intensity": 1.7, "simulation_speed": 2, "seed": 7})
            assert response.status_code == 200
            assert response.json()["status"] == "running"
            assert response.json()["assets"]
            assert response.json()["districts"]
            assert client.get(f"{path}/assets").status_code == 200
            assert client.get(f"{path}/statistics").status_code == 200
            assert client.get(f"{path}/simulation").json()["city_id"] == str(city_id)
            assert client.patch(f"{path}/simulation/config", json={"demand_intensity": 2.5}).status_code == 422
            optimization = client.post(f"{path}/optimization")
            assert optimization.status_code == 200
            assert "explanation" in optimization.json()
            assert optimization.json()["recommendation_only"] is True
            current_loads = {item["id"]: item["current_load_kw"] for item in client.get(f"{path}/assets").json()}
            assert current_loads == {item["id"]: item["current_load_kw"] for item in engine.snapshot()["assets"]}
            failure = client.post(f"{path}/assets/{transformer_a}/failure")
            assert failure.status_code == 200
            assert failure.json()["impact"]["recovery_status"]
            restored = client.post(f"{path}/assets/{transformer_a}/restore")
            assert restored.json()["assets"][1]["operational_status"] == "operational"
            source_failure = client.post(f"{path}/assets/{source}/failure")
            assert source_failure.json()["snapshot"]["active_substations"] == 0
            assert source_failure.json()["snapshot"]["generation_kw"] == 0
            assert client.post(f"{path}/assets/{source}/restore").json()["active_substations"] == 1
            interruption = client.post(f"{path}/grid/interruption")
            assert interruption.json()["generation_kw"] == 0
            assert client.post(f"{path}/grid/restore").json()["generation_kw"] > 0
            paused = client.post(f"{path}/simulation/pause")
            assert paused.json()["status"] == "paused"
            stopped = client.post(f"{path}/simulation/stop")
            assert stopped.json()["status"] == "stopped"
    finally:
        app.dependency_overrides.pop(get_db, None)
