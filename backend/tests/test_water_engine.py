from uuid import UUID

import pytest

from app.schemas.water import WaterSnapshotOut
from app.water.engine import WaterAsset, WaterEngine


def make_engine() -> WaterEngine:
    city_id = UUID(int=901)
    return WaterEngine(city_id, (450, 360), [
        WaterAsset(UUID(int=904), "U004", "Nexora Treatment Works", "water_treatment", 820, 615, "operational", 900, ("S-U004",)),
        WaterAsset(UUID(int=905), "U005", "Nexora Reservoir", "reservoir", 110, 100, "operational", 1200, ("S-U005",)),
        WaterAsset(UUID(int=906), "U006", "Nexora Pump Station", "pump_station", 130, 120, "operational", 820, ("S-U006",)),
    ])


def test_snapshot_validates_and_uses_persisted_assets_without_mutating_status():
    engine = make_engine()
    snapshot = WaterSnapshotOut.model_validate(engine.snapshot())
    assert {item.code for item in snapshot.assets} == {"U004", "U005", "U006"}
    assert {item.code: item.recorded_status for item in snapshot.assets} == {
        "U004": "operational", "U005": "operational", "U006": "operational"
    }
    assert snapshot.reservoir_level_m3 == pytest.approx(snapshot.reservoir_capacity_m3 * 0.72)
    engine.fail_asset(UUID(int=906))
    failed = WaterSnapshotOut.model_validate(engine.snapshot())
    assert next(asset for asset in failed.assets if asset.code == "U006").operational_status == "failed"
    assert next(asset for asset in failed.assets if asset.code == "U006").recorded_status == "operational"


def test_water_model_supports_city_local_asset_codes_without_nexora_identifiers():
    city_id = UUID(int=1901)
    engine = WaterEngine(city_id, (450, 360), [
        WaterAsset(UUID(int=1904), "PLANT-A", "Treatment", "water_treatment", 10, 20, "online", 700),
        WaterAsset(UUID(int=1905), "STORAGE-A", "Storage", "reservoir", 30, 40, "online", 950),
        WaterAsset(UUID(int=1906), "PUMP-A", "Pump", "pump_station", 50, 60, "online", 650),
    ])
    snapshot = WaterSnapshotOut.model_validate(engine.snapshot())
    assert snapshot.city_id == city_id
    assert {item.code for item in snapshot.assets} == {"PLANT-A", "STORAGE-A", "PUMP-A"}
    assert snapshot.reservoir_capacity_m3 == 950
    assert {pipe.code for pipe in snapshot.pipelines} == {f"P-W{index:02}" for index in range(1, 9)}


def test_distribution_respects_pipe_capacity_and_accounts_for_all_demand():
    engine = make_engine()
    engine.start(demand_intensity=1.8, simulation_speed=1, seed=42)
    snapshot = WaterSnapshotOut.model_validate(engine.snapshot())
    assert snapshot.distributed_m3h + snapshot.unserved_m3h == pytest.approx(snapshot.demand_m3h, abs=0.02)
    assert all(pipe.flow_m3h <= pipe.capacity_m3h + 0.01 for pipe in snapshot.pipelines)
    assert snapshot.mass_balance.demand_accounted_m3h == pytest.approx(snapshot.demand_m3h, abs=0.02)
    assert snapshot.mass_balance.reservoir_change_m3h + snapshot.mass_balance.distributed_plus_loss_m3h == pytest.approx(snapshot.mass_balance.treated_m3h, abs=0.02)
    assert all(d.distributed_m3h <= d.demand_m3h + 0.01 for d in snapshot.districts)


def test_simulation_advances_storage_within_capacity_and_tracks_consumption():
    engine = make_engine()
    engine.start(demand_intensity=1.0, simulation_speed=8, seed=42)
    for _ in range(12):
        engine.advance(10)
    snapshot = WaterSnapshotOut.model_validate(engine.snapshot())
    assert 0 <= snapshot.reservoir_level_m3 <= snapshot.reservoir_capacity_m3
    assert snapshot.leakage_volume_m3 >= 0
    assert snapshot.tick == 12
    assert sum(d.consumption_m3 for d in snapshot.districts) > 0


def test_leak_is_detected_and_repair_restores_baseline():
    engine = make_engine()
    pipeline = engine.pipelines["P-W03"]
    engine.leak_pipeline(pipeline.id, "high")
    snapshot = WaterSnapshotOut.model_validate(engine.snapshot())
    alert = next(item for item in snapshot.alerts if item.pipeline_code == "P-W03")
    assert alert.leakage_m3h > 0
    assert alert.affected_districts
    assert next(pipe for pipe in snapshot.pipelines if pipe.code == "P-W03").operational_status == "leaking"
    engine.repair_pipeline(pipeline.id)
    repaired = WaterSnapshotOut.model_validate(engine.snapshot())
    assert not any(alert.pipeline_code == "P-W03" for alert in repaired.alerts)


def test_isolated_segment_can_use_alternate_paths_and_repair_reopens_it():
    engine = make_engine()
    before = engine.snapshot()["distributed_m3h"]
    pipeline = engine.pipelines["P-W03"]
    engine.isolate_pipeline(pipeline.id)
    isolated = WaterSnapshotOut.model_validate(engine.snapshot())
    assert next(pipe for pipe in isolated.pipelines if pipe.code == "P-W03").operational_status == "isolated"
    assert isolated.distributed_m3h > 0
    assert isolated.distributed_m3h >= before * 0.5
    engine.repair_pipeline(pipeline.id)
    assert next(pipe for pipe in engine.snapshot()["pipelines"] if pipe["code"] == "P-W03")["operational_status"] == "normal"


def test_optimization_is_advisory_conserves_demand_and_does_not_mutate_live_flow():
    engine = make_engine()
    before = engine.snapshot()
    recommendation = engine.optimize()
    after = engine.snapshot()
    assert recommendation["recommendation_only"] is True
    assert recommendation["accounted_demand_m3h"] == pytest.approx(recommendation["demand_m3h"], abs=0.02)
    assert recommendation["distributed_after_m3h"] <= recommendation["demand_m3h"] + 0.01
    assert recommendation["recommended_distribution_m3h"] == recommendation["current_distribution_m3h"] or recommendation["availability_improvement_m3h"] > 0
    assert before["distributed_m3h"] == after["distributed_m3h"]
    assert before["districts"] == after["districts"]


@pytest.mark.parametrize("code", ["U004", "U005", "U006"])
def test_asset_failure_and_restore_changes_only_runtime_state(code: str):
    engine = make_engine()
    asset = engine.assets[code]
    engine.fail_asset(asset.id)
    failed = next(item for item in engine.snapshot()["assets"] if item["code"] == code)
    assert failed["operational_status"] == "failed"
    assert failed["recorded_status"] == "operational"
    engine.restore_asset(asset.id)
    restored = next(item for item in engine.snapshot()["assets"] if item["code"] == code)
    assert restored["operational_status"] == "operational"


def test_grid_interruption_stops_supply_until_power_is_restored():
    engine = make_engine()
    engine.interrupt_grid()
    assert engine.snapshot()["distributed_m3h"] == 0
    engine.restore_grid()
    assert engine.snapshot()["distributed_m3h"] > 0


def test_required_assets_and_unknown_pipelines_are_validated():
    with pytest.raises(ValueError, match="requires treatment, reservoir, and pump assets"):
        WaterEngine(UUID(int=1), (450, 360), [])
    with pytest.raises(KeyError):
        make_engine().fail_pipeline(UUID(int=12345))
