from uuid import UUID

import pytest

from app.energy.engine import EnergyEngine, GridAsset


def make_engine():
    city = UUID(int=88)
    assets = [
        GridAsset(UUID(int=1), "U001", "Nexora East Substation", "substation", 820, 615, "operational", 10_000, 11, ("S-U001",)),
        GridAsset(UUID(int=2), "U002", "Central Grid Transformer", "transformer", 485, 355, "operational", 4_700, 0.415, ("S-U002",)),
        GridAsset(UUID(int=3), "U003", "West District Transformer", "transformer", 75, 365, "operational", 3_600, 0.415, ()),
    ]
    return EnergyEngine(city, (450, 360), assets)


def test_demand_generation_history_and_consumption_are_deterministic():
    first, second = make_engine(), make_engine()
    first.start(demand_intensity=0.9, simulation_speed=2, seed=13)
    second.start(demand_intensity=0.9, simulation_speed=2, seed=13)
    assert first.snapshot()["demand_kw"] == second.snapshot()["demand_kw"]
    assert sum(item["demand_kw"] for item in first.snapshot()["districts"]) == pytest.approx(first.snapshot()["demand_kw"], abs=0.2)
    before = first.snapshot()["consumption_kwh"]
    first.advance(60)
    second.advance(60)
    result = first.snapshot()
    assert result["tick"] == 1
    assert result["consumption_kwh"] > before
    assert sum(item["consumption_kwh"] for item in result["districts"]) == pytest.approx(result["consumption_kwh"], abs=0.002)
    assert result["demand_kw"] == second.snapshot()["demand_kw"]
    assert result["history"][-1] == second.snapshot()["history"][-1]
    assert result["available_capacity_kw"] == 8_300
    assert result["utilization_pct"] <= 100


def test_asset_loading_overload_optimizer_and_recovery():
    engine = make_engine()
    engine.start(demand_intensity=2.0)
    initial = engine.snapshot()
    assert all(asset["capacity_kw"] > 0 for asset in initial["assets"])
    assert len(initial["districts"]) == 3
    assert initial["overloaded_asset_ids"]
    recommendation = engine.optimize()
    assert recommendation["before_utilization_pct"]
    assert recommendation["overload_reduction_kw"] > 0
    transformer = UUID(int=2)
    affected = engine.fail_asset(transformer)
    failed = engine.snapshot()
    assert failed["assets"][1]["operational_status"] == "failed"
    assert set(affected).issubset({item["name"] for item in failed["districts"]})
    engine.restore_asset(transformer)
    assert all(item["operational_status"] == "operational" for item in engine.snapshot()["assets"])
    engine.interrupt_grid()
    interrupted = engine.snapshot()
    assert interrupted["generation_kw"] == 0
    assert len(interrupted["affected_districts"]) == 3
    engine.restore_grid()
    assert engine.snapshot()["generation_kw"] > 0


def test_simulation_controls_and_configuration_validation():
    engine = make_engine()
    engine.start()
    engine.pause()
    engine.advance(30)
    assert engine.snapshot()["tick"] == 0
    engine.resume()
    engine.configure(simulation_speed=4, demand_intensity=1.2)
    engine.advance(10)
    assert engine.snapshot()["elapsed_seconds"] == 40
    engine.stop()
    assert engine.snapshot()["status"] == "stopped"
    with pytest.raises(ValueError):
        engine.configure(demand_intensity=3)
