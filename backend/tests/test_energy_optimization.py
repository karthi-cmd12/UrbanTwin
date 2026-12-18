from uuid import UUID

import pytest

from app.energy.engine import EnergyEngine, GridAsset

CENTRAL = UUID(int=2)
WEST = UUID(int=3)


def engine_with_loads(central_kw: float, west_kw: float) -> EnergyEngine:
    engine = EnergyEngine(
        UUID(int=88),
        (450, 360),
        [
            GridAsset(UUID(int=1), "U001", "Substation", "substation", 820, 615, "operational", 10_000, 11),
            GridAsset(CENTRAL, "U002", "Central Transformer", "transformer", 485, 355, "operational", 4_700, 0.415),
            GridAsset(WEST, "U003", "West Transformer", "transformer", 75, 365, "operational", 3_600, 0.415),
        ],
    )
    # Pin the synthetic district inputs so optimizer assertions are repeatable
    # and independent of the time-of-day demand curve.
    engine._district_demands = lambda: {  # type: ignore[method-assign]
        "Central": central_kw,
        "East": 0.0,
        "West": west_kw,
    }
    return engine


def test_recommendation_transfers_from_higher_to_lower_utilization():
    engine = engine_with_loads(3193.6, 1560.6)
    result = engine.optimize()

    assert result["transfers"] == [{
        "from_asset_id": str(CENTRAL),
        "to_asset_id": str(WEST),
        "amount_kw": 501.5,
    }]
    assert result["recommended_load_kw"][str(CENTRAL)] < result["before_load_kw"][str(CENTRAL)]
    assert result["recommended_load_kw"][str(WEST)] > result["before_load_kw"][str(WEST)]
    assert result["transfer_kw"] == 501.5


def test_capacity_weighting_improves_and_balances_utilization():
    result = engine_with_loads(3193.6, 1560.6).optimize()

    assert result["after_utilization_pct"][str(CENTRAL)] == pytest.approx(57.3)
    assert result["after_utilization_pct"][str(WEST)] == pytest.approx(57.3)
    assert result["imbalance_after_pct"] < result["imbalance_before_pct"]
    assert result["imbalance_after_pct"] == 0


def test_recommendation_never_exceeds_capacity_and_accounts_for_infeasible_demand():
    result = engine_with_loads(10_000, 5_000).optimize()

    assert result["recommended_load_kw"][str(CENTRAL)] == 4_700
    assert result["recommended_load_kw"][str(WEST)] == 3_600
    assert result["remaining_unserved_kw"] == 6_700
    assert result["accounted_demand_kw"] == result["demand_kw"]
    assert result["overload_after_kw"] == 0


def test_already_balanced_assets_do_not_get_an_unnecessary_transfer():
    result = engine_with_loads(2_350, 1_800).optimize()

    assert result["transfer_kw"] == 0
    assert result["transfers"] == []
    assert result["recommended_load_kw"] == result["before_load_kw"]
    assert result["imbalance_after_pct"] == result["imbalance_before_pct"]


def test_feasible_distribution_removes_transformer_overload():
    result = engine_with_loads(5_000, 200).optimize()

    assert result["remaining_unserved_kw"] == 0
    assert result["overload_before_kw"] == 300
    assert result["overload_after_kw"] == 0
    assert result["overload_reduction_kw"] == 300
    assert result["accounted_demand_kw"] == result["demand_kw"]


def test_total_city_load_is_conserved_for_feasible_and_unfeasible_distribution():
    feasible = engine_with_loads(3_000, 2_000).optimize()
    constrained = engine_with_loads(10_000, 5_000).optimize()

    assert feasible["recommended_total_load_kw"] + feasible["remaining_unserved_kw"] == pytest.approx(feasible["demand_kw"])
    assert constrained["recommended_total_load_kw"] + constrained["remaining_unserved_kw"] == pytest.approx(constrained["demand_kw"])


def test_failed_transformer_is_excluded_and_unserved_load_is_reported():
    engine = engine_with_loads(3_193.6, 1_560.6)
    engine.fail_asset(CENTRAL)
    result = engine.optimize()

    assert str(CENTRAL) not in result["recommended_load_kw"]
    assert result["recommended_load_kw"][str(WEST)] == 3_600
    assert result["remaining_unserved_kw"] > 0
    assert result["accounted_demand_kw"] == result["demand_kw"]


def test_no_operational_transformer_returns_no_transfer_and_full_unserved_demand():
    engine = engine_with_loads(3_193.6, 1_560.6)
    engine.fail_asset(CENTRAL)
    engine.fail_asset(WEST)
    result = engine.optimize()

    assert result["recommended_load_kw"] == {}
    assert result["transfers"] == []
    assert result["transfer_kw"] == 0
    assert result["remaining_unserved_kw"] == result["demand_kw"]
