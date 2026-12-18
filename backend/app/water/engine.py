from __future__ import annotations

import heapq
from collections import deque
from dataclasses import dataclass
from math import hypot, pi, sin
from typing import Any
from uuid import UUID, uuid5

WATER_ASSET_TYPES = {"water_treatment", "reservoir", "pump_station"}
DISTRICTS = ("Central", "East", "West")
BASE_DEMAND_M3H = {"Central": 280.0, "East": 225.0, "West": 205.0}
RESERVOIR_INITIAL_FRACTION = 0.72
BASE_LEAKAGE = {"P-W01": 0.003, "P-W02": 0.003, "P-W03": 0.005, "P-W04": 0.004, "P-W05": 0.004, "P-W06": 0.004, "P-W07": 0.006, "P-W08": 0.006}
PIPE_CAPACITY_M3H = {"P-W01": 1100.0, "P-W02": 1000.0, "P-W03": 650.0, "P-W04": 440.0, "P-W05": 440.0, "P-W06": 240.0, "P-W07": 340.0, "P-W08": 360.0}


@dataclass(frozen=True)
class WaterAsset:
    id: UUID
    code: str
    name: str
    asset_type: str
    x: float
    y: float
    recorded_status: str
    capacity: float
    sensor_codes: tuple[str, ...] = ()


@dataclass(frozen=True)
class PipeDefinition:
    id: UUID
    code: str
    name: str
    start_node: str
    end_node: str
    length_m: float
    capacity_m3h: float
    base_leakage_pct: float
    start_xy: tuple[float, float]
    end_xy: tuple[float, float]


class WaterEngine:
    """Deterministic, educational distribution model using persisted water assets."""

    def __init__(self, city_id: UUID, center: tuple[float, float], assets: list[WaterAsset]):
        self.city_id = city_id
        self.center = center
        self.assets = {asset.code: asset for asset in assets if asset.asset_type in WATER_ASSET_TYPES}
        by_type = {
            asset_type: sorted((asset for asset in self.assets.values() if asset.asset_type == asset_type), key=lambda item: item.code)
            for asset_type in WATER_ASSET_TYPES
        }
        if any(not by_type[asset_type] for asset_type in WATER_ASSET_TYPES):
            raise ValueError("Water simulation requires treatment, reservoir, and pump assets")
        self.treatment_asset, self.reservoir_asset, self.pump_asset = (
            by_type["water_treatment"][0], by_type["reservoir"][0], by_type["pump_station"][0]
        )
        self.assets_by_id = {asset.id: asset for asset in self.assets.values()}
        self.capacities = {asset.id: asset.capacity for asset in self.assets.values()}
        self.failed_asset_ids = {asset.id for asset in self.assets.values() if asset.recorded_status.lower() not in {"operational", "active", "online"}}
        self.grid_interrupted = False
        self.demand_intensity = 0.88
        self.simulation_speed = 1.0
        self.supply_factor = 0.82
        self.seed = 42
        self.status = "stopped"
        self.elapsed_seconds = 0.0
        self.tick = 0
        self.reservoir_level_m3 = self.capacities[self.reservoir_asset.id] * RESERVOIR_INITIAL_FRACTION
        self.consumed_m3 = {district: 0.0 for district in DISTRICTS}
        self.cumulative_loss_m3 = 0.0
        self.history: deque[dict[str, Any]] = deque(maxlen=120)
        self.optimization: dict[str, Any] | None = None
        self.leak_levels: dict[str, float] = dict(BASE_LEAKAGE)
        self.isolated_pipelines: set[str] = set()
        self.failed_pipelines: set[str] = set()
        self.pipelines = self._build_pipelines()
        self._record()

    def _build_pipelines(self) -> dict[str, PipeDefinition]:
        plant, reservoir, pump = self.treatment_asset, self.reservoir_asset, self.pump_asset
        cx, cy = self.center
        nodes = {
            "TREATMENT": (plant.x, plant.y), "RESERVOIR": (reservoir.x, reservoir.y),
            "PUMP": (pump.x, pump.y), "CENTRAL": (cx, cy),
            "EAST": (cx + 365.0, cy), "WEST": (max(0.0, cx - 365.0), cy),
        }
        links = [
            ("P-W01", "Treatment main", "TREATMENT", "RESERVOIR"),
            ("P-W02", "Reservoir feed", "RESERVOIR", "PUMP"),
            ("P-W03", "Pump to central trunk", "PUMP", "CENTRAL"),
            ("P-W04", "Central east main", "CENTRAL", "EAST"),
            ("P-W05", "Central west main", "CENTRAL", "WEST"),
            ("P-W06", "East west cross-main", "EAST", "WEST"),
            ("P-W07", "Pump east secondary", "PUMP", "EAST"),
            ("P-W08", "Pump west secondary", "PUMP", "WEST"),
        ]
        return {
            code: PipeDefinition(
                id=uuid5(self.city_id, code), code=code, name=name, start_node=start, end_node=end,
                length_m=round(hypot(nodes[end][0] - nodes[start][0], nodes[end][1] - nodes[start][1]), 1),
                capacity_m3h=PIPE_CAPACITY_M3H[code], base_leakage_pct=BASE_LEAKAGE[code],
                start_xy=nodes[start], end_xy=nodes[end],
            )
            for code, name, start, end in links
        }

    def configure(self, demand_intensity: float | None = None, simulation_speed: float | None = None, supply_factor: float | None = None) -> None:
        for value, lower, upper, label in (
            (demand_intensity, 0.2, 2.0, "demand_intensity"),
            (simulation_speed, 0.25, 8.0, "simulation_speed"),
            (supply_factor, 0.3, 1.0, "supply_factor"),
        ):
            if value is not None and not lower <= value <= upper:
                raise ValueError(f"{label} must be between {lower} and {upper}")
        changed = any(value is not None and value != current for value, current in (
            (demand_intensity, self.demand_intensity), (simulation_speed, self.simulation_speed),
            (supply_factor, self.supply_factor),
        ))
        if demand_intensity is not None:
            self.demand_intensity = demand_intensity
        if simulation_speed is not None:
            self.simulation_speed = simulation_speed
        if supply_factor is not None:
            self.supply_factor = supply_factor
        if changed:
            self.optimization = None

    def start(self, demand_intensity: float = 0.88, simulation_speed: float = 1.0, seed: int = 42) -> None:
        if seed < 0:
            raise ValueError("seed must be non-negative")
        self.configure(demand_intensity=demand_intensity, simulation_speed=simulation_speed)
        self.seed = seed
        self.status = "running"
        self.elapsed_seconds = 0.0
        self.tick = 0
        self.consumed_m3 = {district: 0.0 for district in DISTRICTS}
        self.cumulative_loss_m3 = 0.0
        self.history.clear()
        self.optimization = None
        self._record()

    def pause(self) -> None:
        if self.status == "running":
            self.status = "paused"

    def resume(self) -> None:
        if self.status in {"stopped", "paused"}:
            self.status = "running"

    def stop(self) -> None:
        self.status = "stopped"

    def _district_demands(self) -> dict[str, float]:
        hour = (7 + self.elapsed_seconds / 600) % 24
        morning_evening = 0.78 + 0.22 * (0.5 + 0.5 * sin((hour - 7) * 2 * pi / 24))
        commercial = 0.72 + 0.28 * max(0.0, sin((hour - 6) * pi / 14))
        profile = {"Central": commercial * 0.6 + morning_evening * 0.4, "East": morning_evening, "West": 0.84 + 0.16 * commercial}
        seed_scale = 1 + ((self.seed % 7) - 3) * 0.003
        return {district: BASE_DEMAND_M3H[district] * self.demand_intensity * profile[district] * seed_scale for district in DISTRICTS}

    def _reservoir_asset(self) -> WaterAsset:
        return self.reservoir_asset

    def _active_pipe(self, code: str) -> bool:
        return code not in self.isolated_pipelines and code not in self.failed_pipelines

    def _find_path(self, destination: str, residual: dict[str, float]) -> list[tuple[PipeDefinition, bool]] | None:
        adjacency: dict[str, list[tuple[str, PipeDefinition, bool]]] = {}
        for code, pipe in self.pipelines.items():
            if code in {"P-W01", "P-W02"} or not self._active_pipe(code) or residual.get(code, 0.0) <= 1e-8:
                continue
            adjacency.setdefault(pipe.start_node, []).append((pipe.end_node, pipe, True))
            adjacency.setdefault(pipe.end_node, []).append((pipe.start_node, pipe, False))
        queue: list[tuple[float, tuple[str, ...], str]] = [(0.0, (), "PUMP")]
        costs = {"PUMP": 0.0}
        previous: dict[str, tuple[str, PipeDefinition, bool]] = {}
        while queue:
            cost, _, node = heapq.heappop(queue)
            if cost != costs.get(node):
                continue
            if node == destination:
                break
            for other, pipe, forward in adjacency.get(node, []):
                candidate = cost + pipe.length_m
                if candidate < costs.get(other, float("inf")):
                    costs[other] = candidate
                    previous[other] = (node, pipe, forward)
                    heapq.heappush(queue, (candidate, (pipe.code,), other))
        if destination not in costs:
            return None
        path: list[tuple[PipeDefinition, bool]] = []
        node = destination
        while node != "PUMP":
            parent, pipe, forward = previous[node]
            path.append((pipe, forward))
            node = parent
        path.reverse()
        return path

    def _district_flow(
        self, demand: dict[str, float], source_available: float, priorities: dict[str, float]
    ) -> tuple[dict[str, float], dict[str, float], dict[str, float], dict[str, set[str]], dict[str, float], dict[str, list[float]], float]:
        district_nodes = {"Central": "CENTRAL", "East": "EAST", "West": "WEST"}
        residual = {
            code: pipe.capacity_m3h
            for code, pipe in self.pipelines.items()
            if code not in {"P-W01", "P-W02"} and self._active_pipe(code)
        }
        flows = {code: 0.0 for code in self.pipelines}
        losses = {code: 0.0 for code in self.pipelines}
        pressures = {code: 0.0 for code in self.pipelines}
        directions = {code: [0.0, 0.0] for code in self.pipelines}
        district_paths = {district: set() for district in DISTRICTS}
        distributed = {district: 0.0 for district in DISTRICTS}
        source_remaining = max(0.0, source_available)
        unmet = dict(demand)
        order = sorted(DISTRICTS, key=lambda district: (-priorities[district], district))

        for _ in range(len(DISTRICTS) + 1):
            total_unmet = sum(max(0.0, value) for value in unmet.values())
            if source_remaining <= 1e-7 or total_unmet <= 1e-7:
                break
            progress = False
            # Equal-priority mode splits the available delivery by remaining
            # demand; operating mode uses deterministic district priority weights.
            weights_total = sum(max(0.0, unmet[d] * priorities[d]) for d in DISTRICTS)
            gross_budget = source_remaining
            for district in order:
                if unmet[district] <= 1e-7 or source_remaining <= 1e-7:
                    continue
                share = max(0.0, unmet[district] * priorities[district]) / weights_total if weights_total else 0.0
                desired_delivery = min(unmet[district], gross_budget * share * 0.985)
                if desired_delivery <= 1e-7:
                    continue
                path = self._find_path(district_nodes[district], residual)
                if not path:
                    continue
                retention = 1.0
                max_gross = source_remaining
                for pipe, _ in path:
                    max_gross = min(max_gross, residual[pipe.code] / max(retention, 1e-9))
                    retention *= 1 - self.leak_levels[pipe.code]
                gross = min(max_gross, desired_delivery / max(retention, 1e-9))
                delivered = gross * retention
                if gross <= 1e-7 or delivered <= 1e-7:
                    continue
                flow_at_node = gross
                distance = 0.0
                for pipe, forward in path:
                    pipe_flow = flow_at_node
                    leak = pipe_flow * self.leak_levels[pipe.code]
                    flows[pipe.code] += pipe_flow
                    losses[pipe.code] += leak
                    directions[pipe.code][0 if forward else 1] += pipe_flow
                    residual[pipe.code] = max(0.0, residual[pipe.code] - pipe_flow)
                    distance += pipe.length_m
                    pressure = max(0.2, 5.0 - distance / 1000 * 0.35 - pipe_flow / pipe.capacity_m3h * 1.1 - self.leak_levels[pipe.code] * 3)
                    pressures[pipe.code] = min(pressure, pressures[pipe.code]) if pressures[pipe.code] else pressure
                    district_paths[district].add(pipe.code)
                    flow_at_node -= leak
                source_remaining -= gross
                distributed[district] += delivered
                unmet[district] = max(0.0, unmet[district] - delivered)
                progress = True
            if not progress:
                break
        return distributed, flows, losses, district_paths, pressures, directions, max(0.0, source_available - source_remaining)

    @staticmethod
    def _flow_direction(directions: dict[str, list[float]], code: str) -> str:
        forward, reverse = directions.get(code, [0.0, 0.0])
        return "both" if forward > 1e-8 and reverse > 1e-8 else "start_to_end" if forward > 1e-8 else "end_to_start" if reverse > 1e-8 else "none"

    def _calculate(self, horizon_hours: float = 1.0, balanced: bool = False) -> dict[str, Any]:
        horizon = max(horizon_hours, 1e-6)
        demands = self._district_demands()
        treatment_asset, reservoir_asset, pump_asset = self.treatment_asset, self.reservoir_asset, self.pump_asset
        reservoir_up = reservoir_asset.id not in self.failed_asset_ids
        treatment_up = treatment_asset.id not in self.failed_asset_ids
        pump_up = pump_asset.id not in self.failed_asset_ids
        chain_up = reservoir_up and not self.grid_interrupted
        retention01 = 1 - self.leak_levels["P-W01"]
        retention02 = 1 - self.leak_levels["P-W02"]
        treatment_potential = 0.0
        if treatment_up and chain_up and self._active_pipe("P-W01"):
            treatment_potential = min(self.capacities[treatment_asset.id] * self.supply_factor, self.pipelines["P-W01"].capacity_m3h)
        treated_to_reservoir = treatment_potential * retention01
        source_available = 0.0
        if pump_up and chain_up and self._active_pipe("P-W02"):
            source_available = min(
                self.capacities[pump_asset.id],
                self.pipelines["P-W02"].capacity_m3h * retention02,
                (self.reservoir_level_m3 / horizon + treated_to_reservoir) * retention02,
            )
        priorities = {district: 1.0 for district in DISTRICTS} if balanced else {"Central": 1.18, "East": 1.0, "West": 0.86}
        distributed, network_flows, network_losses, district_paths, pressure_by_pipe, directions, pump_flow = self._district_flow(demands, source_available, priorities)
        reservoir_withdrawal = pump_flow / max(retention02, 1e-9)
        treatment = treatment_potential
        if chain_up and self._active_pipe("P-W01"):
            space_rate = max(0.0, (self.capacities[reservoir_asset.id] - self.reservoir_level_m3) / horizon)
            treatment = min(treatment_potential, (space_rate + reservoir_withdrawal) / max(retention01, 1e-9))
        else:
            treatment = 0.0
        inlet_flow = treatment
        network_flows["P-W01"] = inlet_flow
        network_losses["P-W01"] = inlet_flow * self.leak_levels["P-W01"]
        network_flows["P-W02"] = reservoir_withdrawal
        network_losses["P-W02"] = reservoir_withdrawal * self.leak_levels["P-W02"]
        if network_flows["P-W01"] > 0:
            pressure_by_pipe["P-W01"] = 4.9
            directions["P-W01"][0] = network_flows["P-W01"]
        if network_flows["P-W02"] > 0:
            pressure_by_pipe["P-W02"] = 4.6
            directions["P-W02"][0] = network_flows["P-W02"]
        if not self._active_pipe("P-W01"):
            network_flows["P-W01"] = network_losses["P-W01"] = 0.0
        if not self._active_pipe("P-W02"):
            network_flows["P-W02"] = network_losses["P-W02"] = 0.0
        total_demand = sum(demands.values())
        total_distributed = sum(distributed.values())
        total_loss = sum(network_losses.values())
        pipeline_outputs = []
        alerts = []
        for code, pipe in self.pipelines.items():
            flow = network_flows[code]
            leak_rate = network_losses[code]
            leak_detected = self.leak_levels[code] > pipe.base_leakage_pct * 2 and leak_rate >= 0.1
            isolated = code in self.isolated_pipelines
            failed = code in self.failed_pipelines
            pressure = pressure_by_pipe.get(code, 0.0)
            health = "failed" if failed else "isolated" if isolated else "leaking" if leak_detected else "low_pressure" if flow > 0 and pressure < 2.3 else "normal"
            flow_direction = self._flow_direction(directions, code)
            districts = list(DISTRICTS) if code in {"P-W01", "P-W02"} and flow > 0 else [district for district in DISTRICTS if code in district_paths[district]]
            item = {"id": str(pipe.id), "code": code, "name": pipe.name, "start_node": pipe.start_node, "end_node": pipe.end_node, "length_m": pipe.length_m, "capacity_m3h": pipe.capacity_m3h, "flow_m3h": round(flow, 2), "pressure_bar": round(pressure, 2), "operational_status": health, "leakage_pct": round(self.leak_levels[code] * 100, 2), "leakage_m3h": round(leak_rate, 2), "coordinates": [list(pipe.start_xy), list(pipe.end_xy)], "flow_direction": flow_direction, "affected_districts": districts, "detected": leak_detected}
            pipeline_outputs.append(item)
            if leak_detected:
                severity = "high" if leak_rate >= 25 else "medium" if leak_rate >= 8 else "low"
                alerts.append({"pipeline_id": str(pipe.id), "pipeline_code": code, "severity": severity, "leakage_m3h": round(leak_rate, 2), "pressure_bar": round(pressure, 2), "affected_districts": districts, "message": f"Abnormal flow loss detected on {code}; isolate the segment and repair it after inspection."})
        assets_output = []
        for asset in self.assets.values():
            failed = asset.id in self.failed_asset_ids
            status = "failed" if failed else "interrupted" if self.grid_interrupted else "operational"
            capacity = self.capacities[asset.id]
            if asset.asset_type == "water_treatment":
                load = treatment
            elif asset.asset_type == "reservoir":
                load = self.reservoir_level_m3
            else:
                load = pump_flow
            assets_output.append({"id": str(asset.id), "code": asset.code, "name": asset.name, "asset_type": asset.asset_type, "x": asset.x, "y": asset.y, "recorded_status": asset.recorded_status, "operational_status": status, "capacity": round(capacity, 2), "current_load": round(load, 2), "utilization_pct": round(load / capacity * 100 if capacity else 0, 1), "sensor_codes": list(asset.sensor_codes), "reservoir_level_m3": round(self.reservoir_level_m3, 2) if asset.asset_type == "reservoir" else None})
        return {"demands": demands, "distributed": distributed, "total_demand": total_demand, "total_distributed": total_distributed, "unserved": max(0.0, total_demand - total_distributed), "treatment": treatment, "pump_flow": pump_flow, "source_available": source_available, "leakage": total_loss, "reservoir_withdrawal": reservoir_withdrawal, "reservoir_inflow": treatment * retention01, "reservoir_delta": treatment * retention01 - reservoir_withdrawal, "reservoir_level": self.reservoir_level_m3, "assets": assets_output, "pipelines": pipeline_outputs, "alerts": alerts, "district_paths": district_paths, "distribution_status": "outage" if total_distributed <= 1e-7 else "constrained" if total_distributed + 0.1 < total_demand or alerts else "normal", "districts": [{"name": district, "demand_m3h": round(demands[district], 2), "distributed_m3h": round(distributed[district], 2), "unserved_m3h": round(max(0.0, demands[district] - distributed[district]), 2), "consumption_m3": round(self.consumed_m3[district], 2)} for district in DISTRICTS]}

    def _record(self, metrics: dict[str, Any] | None = None) -> None:
        data = metrics or self._calculate()
        self.history.append({"elapsed_seconds": round(self.elapsed_seconds, 1), "demand_m3h": round(data["total_demand"], 2), "distributed_m3h": round(data["total_distributed"], 2), "reservoir_level_m3": round(data["reservoir_level"], 2), "leakage_m3h": round(data["leakage"], 2), "districts": {item["name"]: item["distributed_m3h"] for item in data["districts"]}})

    def advance(self, elapsed_seconds: float) -> None:
        if self.status != "running" or elapsed_seconds <= 0:
            return
        simulated_seconds = elapsed_seconds * self.simulation_speed
        hours = simulated_seconds / 3600
        metrics = self._calculate(hours)
        reservoir = self._reservoir_asset()
        if reservoir.id not in self.failed_asset_ids:
            self.reservoir_level_m3 = min(self.capacities[reservoir.id], max(0.0, self.reservoir_level_m3 + metrics["reservoir_delta"] * hours))
        for district in metrics["districts"]:
            self.consumed_m3[district["name"]] += district["distributed_m3h"] * hours
        self.cumulative_loss_m3 += metrics["leakage"] * hours
        self.elapsed_seconds += simulated_seconds
        self.tick += 1
        self.optimization = None
        self._record(self._calculate())

    def leak_pipeline(self, pipeline_id: UUID, severity: str = "high") -> None:
        pipe = self._pipeline_by_id(pipeline_id)
        rate = {"low": 0.05, "medium": 0.12, "high": 0.22}[severity]
        self.leak_levels[pipe.code] = rate
        self.failed_pipelines.discard(pipe.code)
        self.optimization = None

    def isolate_pipeline(self, pipeline_id: UUID) -> dict[str, Any]:
        pipe = self._pipeline_by_id(pipeline_id)
        before = self._calculate()
        self.isolated_pipelines.add(pipe.code)
        after = self._calculate()
        self.optimization = None
        return {"affected_districts": [item["name"] for item in after["districts"] if item["unserved_m3h"] > 0], "distributed_before_m3h": round(before["total_distributed"], 2), "distributed_after_m3h": round(after["total_distributed"], 2), "unserved_after_m3h": round(after["unserved"], 2)}

    def repair_pipeline(self, pipeline_id: UUID) -> None:
        pipe = self._pipeline_by_id(pipeline_id)
        self.leak_levels[pipe.code] = pipe.base_leakage_pct
        self.isolated_pipelines.discard(pipe.code)
        self.failed_pipelines.discard(pipe.code)
        self.optimization = None

    def fail_pipeline(self, pipeline_id: UUID) -> None:
        pipe = self._pipeline_by_id(pipeline_id)
        self.failed_pipelines.add(pipe.code)
        self.optimization = None

    def _pipeline_by_id(self, pipeline_id: UUID) -> PipeDefinition:
        pipe = next((item for item in self.pipelines.values() if item.id == pipeline_id), None)
        if pipe is None:
            raise KeyError(pipeline_id)
        return pipe

    def fail_asset(self, asset_id: UUID) -> list[str]:
        asset = self.assets_by_id.get(asset_id)
        if asset is None:
            raise KeyError(asset_id)
        before = self._calculate()
        self.failed_asset_ids.add(asset_id)
        self.optimization = None
        after = self._calculate()
        return [item["name"] for item in after["districts"] if item["unserved_m3h"] > 0 or before["distributed"].get(item["name"], 0) > item["distributed_m3h"]]

    def restore_asset(self, asset_id: UUID) -> None:
        if asset_id not in self.assets_by_id:
            raise KeyError(asset_id)
        self.failed_asset_ids.discard(asset_id)
        self.optimization = None

    def interrupt_grid(self) -> None:
        self.grid_interrupted = True
        self.optimization = None

    def restore_grid(self) -> None:
        self.grid_interrupted = False
        self.optimization = None

    def optimize(self) -> dict[str, Any]:
        current = self._calculate()
        balanced = self._calculate(balanced=True)
        before = {item["name"]: round(current["distributed"].get(item["name"], 0.0), 2) for item in current["districts"]}
        after = {item["name"]: round(balanced["distributed"].get(item["name"], 0.0), 2) for item in balanced["districts"]}
        demand = round(current["total_demand"], 2)
        distributed = round(sum(after.values()), 2)
        leak_reduction = max(0.0, current["leakage"] - balanced["leakage"])
        improved = sum(after.values()) - sum(before.values())
        balanced_allocation_better = improved > 0.01 or (abs(improved) <= 0.01 and leak_reduction > 0.01)
        if not balanced_allocation_better:
            after = before.copy()
            distributed = round(sum(after.values()), 2)
            leak_reduction = 0.0
            improved = 0.0
        reallocated = sum(max(0.0, after[name] - before[name]) for name in DISTRICTS)
        recommendation = {"recommendation_only": True, "demand_m3h": demand, "current_distribution_m3h": before, "recommended_distribution_m3h": after, "distributed_before_m3h": round(sum(before.values()), 2), "distributed_after_m3h": distributed, "reallocated_m3h": round(reallocated, 2), "water_loss_reduction_m3h": round(leak_reduction, 2), "availability_improvement_m3h": round(max(0.0, improved), 2), "remaining_unserved_m3h": round(max(0.0, demand - distributed), 2), "accounted_demand_m3h": round(distributed + max(0.0, demand - distributed), 2), "explanation": "This advisory compares current district priority allocation with equal-share distribution through the same active treatment, storage, pump, and pipeline constraints. It does not change simulation flows. Recommendations are retained only when they improve availability or reduce losses; no district allocation exceeds available flow or pipeline capacity."}
        self.optimization = recommendation
        return recommendation

    def snapshot(self) -> dict[str, Any]:
        metrics = self._calculate()
        reservoir = self._reservoir_asset()
        capacity = self.capacities[reservoir.id]
        total_demand = metrics["total_demand"]
        total_distributed = metrics["total_distributed"]
        loss_pct = metrics["leakage"] / max(metrics["pump_flow"], 1e-9) * 100 if metrics["pump_flow"] else 0.0
        treatment = self.treatment_asset
        pump = self.pump_asset
        treatment_state = next(item for item in metrics["assets"] if item["id"] == str(treatment.id))
        pump_state = next(item for item in metrics["assets"] if item["id"] == str(pump.id))
        return {"city_id": str(self.city_id), "status": self.status, "simulation_speed": self.simulation_speed, "demand_intensity": self.demand_intensity, "supply_factor": self.supply_factor, "seed": self.seed, "tick": self.tick, "elapsed_seconds": round(self.elapsed_seconds, 1), "demand_m3h": round(total_demand, 2), "treated_supply_m3h": round(metrics["treatment"], 2), "distributed_m3h": round(total_distributed, 2), "pump_flow_m3h": round(metrics["pump_flow"], 2), "available_supply_m3h": round(metrics["source_available"], 2), "unserved_m3h": round(metrics["unserved"], 2), "reservoir_level_m3": round(self.reservoir_level_m3, 2), "reservoir_capacity_m3": round(capacity, 2), "reservoir_pct": round(self.reservoir_level_m3 / capacity * 100, 1), "treatment_capacity_m3h": round(self.capacities[treatment.id], 2), "treatment_utilization_pct": round(treatment_state["utilization_pct"], 1), "pump_capacity_m3h": round(self.capacities[pump.id], 2), "pump_utilization_pct": round(pump_state["utilization_pct"], 1), "water_loss_m3h": round(metrics["leakage"], 2), "water_loss_pct": round(loss_pct, 2), "leakage_volume_m3": round(self.cumulative_loss_m3, 2), "pipeline_network_health": "critical" if any(item["operational_status"] in {"failed", "leaking"} for item in metrics["pipelines"]) else "degraded" if any(item["operational_status"] in {"low_pressure", "isolated"} for item in metrics["pipelines"]) else "normal", "distribution_status": metrics["distribution_status"], "grid_interrupted": self.grid_interrupted, "assets": metrics["assets"], "pipelines": metrics["pipelines"], "districts": metrics["districts"], "alerts": metrics["alerts"], "history": list(self.history), "optimization": self.optimization, "affected_districts": [item["name"] for item in metrics["districts"] if item["unserved_m3h"] > 0], "mass_balance": {"treated_m3h": round(metrics["treatment"], 2), "reservoir_inflow_m3h": round(metrics["reservoir_inflow"], 2), "reservoir_withdrawal_m3h": round(metrics["reservoir_withdrawal"], 2), "reservoir_change_m3h": round(metrics["reservoir_delta"], 2), "distributed_plus_loss_m3h": round(total_distributed + metrics["leakage"], 2), "demand_accounted_m3h": round(total_distributed + metrics["unserved"], 2)}, "model_note": "Synthetic educational water network. Capacity, pressure, and leakage are illustrative and do not represent professional hydraulic simulation."}
