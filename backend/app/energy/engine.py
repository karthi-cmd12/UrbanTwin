from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from math import cos, pi, sin
from typing import Any
from uuid import UUID

DISTRICTS = ("Central", "East", "West")
DISTRICT_FACTORS = {"Central": 1.0, "East": 0.94, "West": 0.86}


@dataclass(frozen=True)
class GridAsset:
    id: UUID
    code: str
    name: str
    asset_type: str
    x: float
    y: float
    recorded_status: str
    capacity_kw: float
    voltage_kv: float
    sensor_ids: tuple[str, ...] = ()


class EnergyEngine:
    """Deterministic educational grid model over the city's persisted assets."""

    def __init__(self, city_id: UUID, center: tuple[float, float], assets: list[GridAsset]):
        self.city_id = city_id
        self.center = center
        self.assets = {asset.id: asset for asset in sorted(assets, key=lambda item: item.code)}
        self.power_assets = {asset.id: asset for asset in self.assets.values() if asset.asset_type in {"substation", "transformer"}}
        self.transformers = {asset.id: asset for asset in self.power_assets.values() if asset.asset_type == "transformer"}
        self.substations = {asset.id: asset for asset in self.power_assets.values() if asset.asset_type == "substation"}
        if not self.power_assets or not self.substations or not self.transformers:
            raise ValueError("Energy model requires at least one substation and one transformer")
        self.status = "stopped"
        self.simulation_speed = 1.0
        self.demand_intensity = 0.82
        self.seed = 42
        self.elapsed_seconds = 0.0
        self.tick = 0
        self.energy_consumed_kwh = 0.0
        self.district_consumption_kwh = {district: 0.0 for district in DISTRICTS}
        self.failed_asset_ids = {asset.id for asset in self.power_assets.values() if asset.recorded_status.lower() not in {"operational", "active", "online"}}
        self.grid_interrupted = False
        self.history: deque[dict[str, Any]] = deque(maxlen=120)
        self.last_optimization: dict[str, Any] | None = None
        self._record()

    def configure(self, demand_intensity: float | None = None, simulation_speed: float | None = None) -> None:
        changed = False
        if demand_intensity is not None:
            if not 0.2 <= demand_intensity <= 2.0:
                raise ValueError("demand_intensity must be between 0.2 and 2.0")
            changed = changed or self.demand_intensity != demand_intensity
            self.demand_intensity = demand_intensity
        if simulation_speed is not None:
            if not 0.25 <= simulation_speed <= 8.0:
                raise ValueError("simulation_speed must be between 0.25 and 8")
            changed = changed or self.simulation_speed != simulation_speed
            self.simulation_speed = simulation_speed
        if changed:
            self.last_optimization = None

    def start(self, demand_intensity: float = 0.82, simulation_speed: float = 1.0, seed: int = 42) -> None:
        self.configure(demand_intensity, simulation_speed)
        if seed < 0:
            raise ValueError("seed must be non-negative")
        self.seed = seed
        self.status = "running"
        self.elapsed_seconds = 0.0
        self.tick = 0
        self.energy_consumed_kwh = 0.0
        self.district_consumption_kwh = {district: 0.0 for district in DISTRICTS}
        self.history.clear()
        self.last_optimization = None
        self._record()

    def pause(self) -> None:
        if self.status == "running":
            self.status = "paused"

    def resume(self) -> None:
        if self.status in {"paused", "stopped"}:
            self.status = "running"

    def stop(self) -> None:
        self.status = "stopped"

    def fail_asset(self, asset_id: UUID) -> list[str]:
        if asset_id not in self.power_assets:
            raise KeyError(asset_id)
        self.failed_asset_ids.add(asset_id)
        self.last_optimization = None
        return self._metrics()["affected_districts"]

    def restore_asset(self, asset_id: UUID) -> None:
        if asset_id not in self.power_assets:
            raise KeyError(asset_id)
        self.failed_asset_ids.discard(asset_id)
        self.last_optimization = None

    def interrupt_grid(self) -> None:
        self.grid_interrupted = True
        self.last_optimization = None

    def restore_grid(self) -> None:
        self.grid_interrupted = False
        self.last_optimization = None

    def advance(self, elapsed_seconds: float) -> None:
        if self.status != "running" or elapsed_seconds <= 0:
            return
        previous_demand = self._metrics()["demand_kw"]
        simulated_delta = elapsed_seconds * self.simulation_speed
        self.elapsed_seconds += simulated_delta
        self.tick += 1
        metrics = self._metrics()
        if abs(metrics["demand_kw"] - previous_demand) > max(5.0, previous_demand * 0.01):
            self.last_optimization = None
        self.energy_consumed_kwh += metrics["generation_kw"] * simulated_delta / 3600
        for district in metrics["districts"]:
            self.district_consumption_kwh[district["name"]] += district["supply_kw"] * simulated_delta / 3600
        self._record(metrics)

    def _district_demands(self) -> dict[str, float]:
        # Accelerate the educational clock: ten simulated minutes advance one modeled hour.
        hour = (7 + self.elapsed_seconds / 600) % 24
        residential = 0.74 + 0.26 * (0.5 + 0.5 * cos((hour - 20) * 2 * pi / 24))
        commercial = 0.68 + 0.32 * max(0.0, sin((hour - 6) * pi / 14))
        industrial = 0.88 + 0.08 * sin((hour - 8) * 2 * pi / 24)
        factors = {"Central": commercial * 0.66 + residential * 0.34, "East": residential * 0.72 + commercial * 0.28, "West": industrial * 0.7 + residential * 0.3}
        seed_factor = 1 + ((self.seed % 7) - 3) * 0.004
        total = 7600 * self.demand_intensity * seed_factor
        return {district: total * DISTRICT_FACTORS[district] * factors[district] / sum(DISTRICT_FACTORS.values()) for district in DISTRICTS}

    def _active_assets(self, asset_type: str) -> list[GridAsset]:
        source = self.substations if asset_type == "substation" else self.transformers
        return [asset for asset in source.values() if asset.id not in self.failed_asset_ids]

    def _district_loads(self, demands: dict[str, float]) -> tuple[dict[UUID, float], dict[str, UUID | None]]:
        active = self._active_assets("transformer")
        loads = {asset.id: 0.0 for asset in self.transformers.values()}
        assignment: dict[str, UUID | None] = {}
        for district, demand in demands.items():
            if not active:
                assignment[district] = None
                continue
            district_x = {"Central": self.center[0], "East": self.center[0] + 365, "West": self.center[0] - 365}[district]
            target = min(active, key=lambda asset: (asset.x - district_x) ** 2 + (asset.y - self.center[1]) ** 2)
            assignment[district] = target.id
            loads[target.id] += demand
        return loads, assignment

    def _metrics(self) -> dict[str, Any]:
        district_demand = self._district_demands()
        transformer_loads, district_assets = self._district_loads(district_demand)
        substation_capacity = sum(asset.capacity_kw for asset in self._active_assets("substation"))
        transformer_capacity = sum(asset.capacity_kw for asset in self._active_assets("transformer"))
        demand_kw = sum(district_demand.values())
        available_capacity = 0.0 if self.grid_interrupted else min(substation_capacity, transformer_capacity)
        generation = min(demand_kw, available_capacity)
        transformer_supply = {
            asset_id: min(load, self.transformers[asset_id].capacity_kw)
            for asset_id, load in transformer_loads.items()
            if asset_id not in self.failed_asset_ids
        }
        source_factor = min(1.0, generation / sum(transformer_supply.values())) if sum(transformer_supply.values()) else 0.0
        districts = []
        for name, demand in district_demand.items():
            assigned = district_assets[name]
            asset = self.transformers.get(assigned) if assigned else None
            load = transformer_loads.get(assigned, 0.0) if assigned else 0.0
            transformer_factor = min(1.0, asset.capacity_kw / load) if asset and load else 0.0
            served = demand * transformer_factor * source_factor if not self.grid_interrupted else 0.0
            districts.append({"name": name, "demand_kw": round(demand, 1), "supply_kw": round(served, 1), "unserved_kw": round(max(0.0, demand - served), 1), "consumption_kwh": round(self.district_consumption_kwh[name], 3), "transformer_id": str(assigned) if assigned else None})
        loads_out = {asset_id: load for asset_id, load in transformer_loads.items()}
        assets_out = []
        overloaded = []
        for asset in self.power_assets.values():
            failed = asset.id in self.failed_asset_ids
            if asset.asset_type == "substation":
                load = demand_kw if not failed and not self.grid_interrupted else 0.0
                capacity = asset.capacity_kw
                health = "failed" if failed else "interrupted" if self.grid_interrupted else "overloaded" if load > capacity else "nominal"
            else:
                load = loads_out.get(asset.id, 0.0)
                capacity = asset.capacity_kw
                health = "failed" if failed else "interrupted" if self.grid_interrupted else "overloaded" if load > capacity else "nominal"
            utilization = load / capacity * 100 if capacity else 0.0
            if health == "overloaded":
                overloaded.append(str(asset.id))
            assets_out.append({"id": str(asset.id), "code": asset.code, "name": asset.name, "asset_type": asset.asset_type, "x": asset.x, "y": asset.y, "recorded_status": asset.recorded_status, "operational_status": "failed" if failed else "interrupted" if self.grid_interrupted else "operational", "health": health, "capacity_kw": round(capacity, 1), "current_load_kw": round(load, 1), "utilization_pct": round(utilization, 1), "voltage_kv": asset.voltage_kv, "sensor_ids": list(asset.sensor_ids), "overloaded": health == "overloaded", "districts": [name for name, asset_id in district_assets.items() if asset_id == asset.id]})
        active_substations = len(self._active_assets("substation")) if not self.grid_interrupted else 0
        status = "outage" if generation == 0 and demand_kw > 0 else "constrained" if overloaded or generation < demand_kw else "normal"
        return {"demand_kw": demand_kw, "generation_kw": generation, "available_capacity_kw": available_capacity, "utilization_pct": demand_kw / available_capacity * 100 if available_capacity else 0.0, "active_substations": active_substations, "overloaded_asset_ids": overloaded, "distribution_status": status, "districts": districts, "assets": assets_out, "affected_districts": [item["name"] for item in districts if item["unserved_kw"] > 0], "transformer_loads": transformer_loads}

    def _record(self, metrics: dict[str, Any] | None = None) -> None:
        data = metrics or self._metrics()
        self.history.append({"elapsed_seconds": round(self.elapsed_seconds, 1), "demand_kw": round(data["demand_kw"], 1), "generation_kw": round(data["generation_kw"], 1), "districts": {item["name"]: item["demand_kw"] for item in data["districts"]}})

    def optimize(self) -> dict[str, Any]:
        metrics = self._metrics()
        transformers = [
            item for item in metrics["assets"]
            if item["asset_type"] == "transformer" and item["operational_status"] == "operational"
        ]
        capacities = {item["id"]: float(item["capacity_kw"]) for item in transformers}
        before = {item["id"]: float(item["current_load_kw"]) for item in transformers}
        demand = round(float(metrics["demand_kw"]), 1)
        total_transformer_capacity = sum(capacities.values())
        deliverable = min(demand, float(metrics["available_capacity_kw"]), total_transformer_capacity)

        # Equalize utilization (load / rated capacity), rather than filling assets
        # in capacity order. The source/grid limit can leave part of city demand unserved.
        after: dict[str, float] = {}
        if transformers and total_transformer_capacity > 0 and deliverable > 0:
            utilization_target = deliverable / total_transformer_capacity
            after = {
                asset_id: min(round(capacity, 1), round(capacity * utilization_target, 1))
                for asset_id, capacity in capacities.items()
            }
            # Round the aggregate once too, then place the tenth-kW remainder on
            # an asset that has the greatest remaining headroom.
            remainder = round(round(deliverable, 1) - sum(after.values()), 1)
            if remainder:
                recipient = max(capacities, key=lambda asset_id: capacities[asset_id] - after[asset_id])
                after[recipient] = min(round(capacities[recipient], 1), round(after[recipient] + remainder, 1))

        recommended_total = round(sum(after.values()), 1)
        remaining_unserved = round(max(0.0, demand - recommended_total), 1)
        before_utilization = {
            asset_id: before[asset_id] / capacities[asset_id] * 100
            for asset_id in capacities
        }
        after_utilization = {
            asset_id: after[asset_id] / capacities[asset_id] * 100
            for asset_id in capacities
        }

        def imbalance(values: dict[str, float]) -> float:
            return max(values.values()) - min(values.values()) if values else 0.0

        imbalance_before = imbalance(before_utilization)
        imbalance_after = imbalance(after_utilization)
        # The capacity-weighted allocation is the minimum-imbalance solution for
        # a fixed deliverable total. Never publish a transfer if rounding or a
        # future change to the solver would make that imbalance worse.
        if round(imbalance_after, 1) > round(imbalance_before, 1):
            # If the balancing candidate fails the non-worsening check, cap the
            # current allocation and report the curtailed portion as unserved.
            # This fallback never transfers load or recommends overload.
            after = {
                asset_id: round(min(before[asset_id], capacities[asset_id]), 1)
                for asset_id in capacities
            }
            after_utilization = {
                asset_id: after[asset_id] / capacities[asset_id] * 100
                for asset_id in capacities
            }
            recommended_total = round(sum(after.values()), 1)
            remaining_unserved = round(max(0.0, demand - recommended_total), 1)
            imbalance_after = imbalance(after_utilization)

        donors = [
            [asset_id, max(0.0, before[asset_id] - after.get(asset_id, 0.0))]
            for asset_id in sorted(capacities, key=lambda key: before_utilization[key], reverse=True)
        ]
        receivers = [
            [asset_id, max(0.0, after.get(asset_id, 0.0) - before[asset_id])]
            for asset_id in sorted(capacities, key=lambda key: before_utilization[key])
        ]
        transfers = []
        donor_index = receiver_index = 0
        while donor_index < len(donors) and receiver_index < len(receivers):
            source_id, surplus = donors[donor_index]
            target_id, headroom = receivers[receiver_index]
            amount = min(surplus, headroom)
            if amount > 1e-8:
                transfers.append({"from_asset_id": source_id, "to_asset_id": target_id, "amount_kw": round(amount, 1)})
                donors[donor_index][1] -= amount
                receivers[receiver_index][1] -= amount
            if donors[donor_index][1] <= 1e-8:
                donor_index += 1
            if receivers[receiver_index][1] <= 1e-8:
                receiver_index += 1

        overload_before = sum(
            max(0.0, before[asset_id] - capacities[asset_id]) for asset_id in capacities
        )
        overload_after = sum(
            max(0.0, after.get(asset_id, 0.0) - capacities[asset_id])
            for asset_id in capacities
        )
        recommendation = {
            "recommendation_only": True,
            "demand_kw": demand,
            "recommended_total_load_kw": recommended_total,
            "accounted_demand_kw": round(recommended_total + remaining_unserved, 1),
            "before_utilization_pct": {key: round(value, 1) for key, value in before_utilization.items()},
            "after_utilization_pct": {key: round(value, 1) for key, value in after_utilization.items()},
            "imbalance_before_pct": round(imbalance_before, 1),
            "imbalance_after_pct": round(imbalance_after, 1),
            "before_load_kw": {key: round(value, 1) for key, value in before.items()},
            "recommended_load_kw": {key: round(value, 1) for key, value in after.items()},
            "transfers": transfers,
            "transfer_kw": round(sum(item["amount_kw"] for item in transfers), 1),
            "overload_before_kw": round(overload_before, 1),
            "overload_after_kw": round(overload_after, 1),
            "overload_reduction_kw": round(max(0.0, overload_before - overload_after), 1),
            "remaining_unserved_kw": remaining_unserved,
            "explanation": "Redistribute load from transformers with higher capacity utilization to operational transformers with spare rated capacity. The recommendation is advisory and does not change the simulated dispatch. Unserved demand is shown separately when available capacity is insufficient.",
        }
        self.last_optimization = recommendation
        return recommendation

    def snapshot(self) -> dict[str, Any]:
        metrics = self._metrics()
        return {"city_id": str(self.city_id), "status": self.status, "simulation_speed": self.simulation_speed, "demand_intensity": self.demand_intensity, "seed": self.seed, "tick": self.tick, "elapsed_seconds": round(self.elapsed_seconds, 1), "demand_kw": round(metrics["demand_kw"], 1), "generation_kw": round(metrics["generation_kw"], 1), "available_capacity_kw": round(metrics["available_capacity_kw"], 1), "consumption_kwh": round(self.energy_consumed_kwh, 3), "utilization_pct": round(metrics["utilization_pct"], 1), "active_substations": metrics["active_substations"], "overloaded_asset_ids": metrics["overloaded_asset_ids"], "distribution_status": metrics["distribution_status"], "grid_interrupted": self.grid_interrupted, "districts": metrics["districts"], "assets": metrics["assets"], "history": list(self.history), "optimization": self.last_optimization, "affected_districts": metrics["affected_districts"], "model_note": "Synthetic educational grid model. Capacity and distribution are illustrative, and the demand profile uses an accelerated clock (10 simulation minutes per modeled hour). No electrical power-flow or protection accuracy is implied."}
