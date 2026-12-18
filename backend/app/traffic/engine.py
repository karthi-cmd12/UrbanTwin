from __future__ import annotations

import random
from dataclasses import dataclass
from uuid import UUID, uuid5

from app.traffic.routing import Edge, Node, Route, find_route


@dataclass
class Vehicle:
    id: UUID
    current_road_id: UUID
    destination_intersection_id: UUID
    route: list[UUID]
    road_index: int
    progress_m: float
    speed_kph: float
    vehicle_type: str
    forward: bool
    no_route: bool = False


class TrafficEngine:
    """Deterministic, graph-constrained traffic runtime for one city."""

    def __init__(self, city_id: UUID, nodes: dict[UUID, Node], edges: dict[UUID, Edge]):
        if not nodes or not edges:
            raise ValueError("Traffic simulation requires intersections and roads")
        self.city_id = city_id
        self.nodes = dict(sorted(nodes.items(), key=lambda item: str(item[0])))
        self.edges = dict(sorted(edges.items(), key=lambda item: str(item[0])))
        self.status = "stopped"
        self.simulation_speed = 1.0
        self.density = 0.45
        self.seed = 42
        self.tick = 0
        self.elapsed_sim_seconds = 0.0
        self.vehicles: dict[UUID, Vehicle] = {}
        self.closed: set[UUID] = set()
        self.last_route: dict | None = None
        self.reroutes: list[dict] = []
        self.rng = random.Random(self.seed)

    def configure(self, density: float | None = None, simulation_speed: float | None = None) -> None:
        if density is not None:
            if not 0 <= density <= 1:
                raise ValueError("density must be between 0 and 1")
            self.density = density
        if simulation_speed is not None:
            if not 0.25 <= simulation_speed <= 8:
                raise ValueError("simulation_speed must be between 0.25 and 8")
            self.simulation_speed = simulation_speed
        if self.status == "running" and density is not None:
            self._populate()

    def start(self, density: float = 0.45, simulation_speed: float = 1, seed: int = 42) -> None:
        self.configure(density, simulation_speed)
        self.seed = seed
        self.rng = random.Random(seed)
        self.tick = 0
        self.elapsed_sim_seconds = 0.0
        self.vehicles.clear()
        self.reroutes.clear()
        self.last_route = None
        self.status = "running"
        self._populate()

    def _populate(self) -> None:
        target = round(len(self.edges) * 2.5 * self.density)
        self.vehicles.clear()
        for index in range(target):
            start = self.rng.choice(list(self.nodes))
            options = [node for node in self.nodes if node != start]
            destination = self.rng.choice(options)
            route = find_route(self.nodes, self.edges, start, destination, self.closed)
            if route is None or not route.road_ids:
                continue
            road_id = route.road_ids[0]
            edge = self.edges[road_id]
            vehicle_id = uuid5(self.city_id, f"{self.seed}:{index}")
            self.vehicles[vehicle_id] = Vehicle(
                id=vehicle_id, current_road_id=road_id, destination_intersection_id=destination,
                route=route.road_ids, road_index=0, progress_m=0.0,
                speed_kph=edge.speed_limit_kph * (0.48 + self.rng.random() * 0.32),
                vehicle_type=("transit" if index % 8 == 0 else "service" if index % 11 == 0 else "private"),
                forward=route.intersection_ids[0] == edge.start,
            )

    def pause(self) -> None:
        if self.status == "running":
            self.status = "paused"

    def resume(self) -> None:
        if self.status in {"paused", "stopped"}:
            if not self.vehicles:
                self._populate()
            self.status = "running"

    def stop(self) -> None:
        self.status = "stopped"
        self.vehicles.clear()
        self.last_route = None

    def close_road(self, road_id: UUID) -> list[dict]:
        if road_id not in self.edges:
            raise KeyError(road_id)
        self.closed.add(road_id)
        changes = []
        for vehicle in self.vehicles.values():
            if road_id not in vehicle.route[vehicle.road_index + 1:]:
                continue
            original = list(vehicle.route[vehicle.road_index + 1:])
            current_edge = self.edges[vehicle.current_road_id]
            node = current_edge.end if vehicle.forward else current_edge.start
            new_route = find_route(self.nodes, self.edges, node, vehicle.destination_intersection_id, self.closed)
            if new_route is None:
                vehicle.route = vehicle.route[:vehicle.road_index + 1]
                vehicle.no_route = True
                changes.append({"vehicle_id": str(vehicle.id), "previous_road_ids": [str(v) for v in original], "road_ids": [], "status": "no_route"})
            else:
                vehicle.route = vehicle.route[:vehicle.road_index + 1] + new_route.road_ids
                changes.append({"vehicle_id": str(vehicle.id), "previous_road_ids": [str(v) for v in original], "road_ids": [str(v) for v in new_route.road_ids], "status": "rerouted"})
        self.reroutes = changes
        return changes

    def reopen_road(self, road_id: UUID) -> None:
        if road_id not in self.edges:
            raise KeyError(road_id)
        self.closed.discard(road_id)
        for vehicle in self.vehicles.values():
            if not vehicle.no_route:
                continue
            edge = self.edges[vehicle.current_road_id]
            endpoint = edge.end if vehicle.forward else edge.start
            route = find_route(self.nodes, self.edges, endpoint, vehicle.destination_intersection_id, self.closed)
            if route is not None and route.road_ids:
                vehicle.route = vehicle.route[:vehicle.road_index + 1] + route.road_ids
                vehicle.no_route = False

    def route(self, origin: UUID, destination: UUID, algorithm: str = "astar") -> dict:
        congestion = self.congestion_map()
        baseline = find_route(self.nodes, self.edges, origin, destination, congestion=congestion, algorithm="dijkstra")
        optimized = find_route(self.nodes, self.edges, origin, destination, self.closed, congestion, algorithm)
        if optimized is None:
            raise ValueError("No route is available between the selected intersections")
        self.last_route = {"road_ids": [str(value) for value in optimized.road_ids], "intersection_ids": [str(value) for value in optimized.intersection_ids]}
        return {"algorithm": algorithm, "baseline": self._route_dict(baseline), "optimized": self._route_dict(optimized), "travel_time_saved_s": (baseline.travel_time_s - optimized.travel_time_s) if baseline else None}

    @staticmethod
    def _route_dict(route: Route | None) -> dict | None:
        if route is None:
            return None
        return {"intersection_ids": [str(value) for value in route.intersection_ids], "road_ids": [str(value) for value in route.road_ids], "distance_m": round(route.distance_m, 1), "travel_time_s": round(route.travel_time_s, 1)}

    def congestion_map(self) -> dict[UUID, float]:
        counts = self._counts()
        return {edge_id: min(1.0, count / max(1, edge.lanes * 8)) for edge_id, edge in self.edges.items() for count in [counts.get(edge_id, 0)]}

    def _counts(self) -> dict[UUID, int]:
        counts: dict[UUID, int] = {}
        for vehicle in self.vehicles.values():
            counts[vehicle.current_road_id] = counts.get(vehicle.current_road_id, 0) + 1
        return counts

    def advance(self, elapsed_seconds: float) -> None:
        if self.status != "running" or elapsed_seconds <= 0:
            return
        self.tick += 1
        self.elapsed_sim_seconds += elapsed_seconds * self.simulation_speed
        remaining_distance = elapsed_seconds * self.simulation_speed
        for vehicle in list(self.vehicles.values()):
            if vehicle.no_route:
                continue
            remaining = remaining_distance * vehicle.speed_kph / 3.6
            while remaining > 0 and vehicle.id in self.vehicles:
                edge = self.edges[vehicle.current_road_id]
                available = edge.length_m - vehicle.progress_m
                if remaining < available:
                    vehicle.progress_m += remaining
                    break
                remaining -= available
                vehicle.progress_m = 0
                endpoint = edge.end if vehicle.forward else edge.start
                node = self.nodes[endpoint]
                if node.has_signal:
                    signal_index = list(self.nodes).index(endpoint)
                    phase = (int(self.elapsed_sim_seconds) + signal_index * 13) % 45
                    if phase >= 30:
                        vehicle.progress_m = edge.length_m
                        break
                vehicle.road_index += 1
                if vehicle.road_index >= len(vehicle.route):
                    destinations = [node_id for node_id in self.nodes if node_id != endpoint]
                    if not destinations:
                        del self.vehicles[vehicle.id]
                        break
                    vehicle.destination_intersection_id = self.rng.choice(destinations)
                    next_route = find_route(self.nodes, self.edges, endpoint, vehicle.destination_intersection_id, self.closed)
                    if next_route is None or not next_route.road_ids:
                        del self.vehicles[vehicle.id]
                        break
                    vehicle.route = next_route.road_ids
                    vehicle.road_index = 0
                next_id = vehicle.route[vehicle.road_index]
                if next_id in self.closed:
                    route = find_route(self.nodes, self.edges, endpoint, vehicle.destination_intersection_id, self.closed)
                    if route is None or not route.road_ids:
                        del self.vehicles[vehicle.id]
                        break
                    vehicle.route = vehicle.route[:vehicle.road_index] + route.road_ids
                    vehicle.road_index = len(vehicle.route) - len(route.road_ids)
                    next_id = vehicle.route[vehicle.road_index]
                vehicle.current_road_id = next_id
                next_edge = self.edges[next_id]
                vehicle.forward = next_edge.start == endpoint
                vehicle.speed_kph = next_edge.speed_limit_kph * max(0.2, 1 - 0.72 * self.congestion_map().get(next_id, 0))

    def snapshot(self) -> dict:
        counts = self._counts()
        congestion = self.congestion_map()
        roads = []
        measured_speeds = []
        congested = 0
        for edge in self.edges.values():
            count = counts.get(edge.id, 0)
            level = congestion[edge.id]
            state = "high" if level >= 0.66 else "moderate" if level >= 0.33 else "low"
            speed = round(sum(v.speed_kph for v in self.vehicles.values() if v.current_road_id == edge.id) / count, 1) if count else None
            if speed is not None:
                measured_speeds.append(speed)
            congested += state == "high"
            roads.append({"road_id": str(edge.id), "code": edge.code, "vehicle_count": count, "density_vehicles_per_km_lane": round(count / max(edge.lanes * edge.length_m / 1000, 0.001), 2), "average_speed_kph": speed, "congestion_pct": round(level * 100, 1), "congestion_level": state, "closed": edge.id in self.closed})
        vehicle_out = []
        for v in self.vehicles.values():
            edge = self.edges[v.current_road_id]
            start, end = self.nodes[edge.start], self.nodes[edge.end]
            ratio = min(1, v.progress_m / edge.length_m)
            if not v.forward:
                ratio = 1 - ratio
            vehicle_out.append({"id": str(v.id), "current_road_id": str(v.current_road_id), "destination_intersection_id": str(v.destination_intersection_id), "route_road_ids": [str(item) for item in v.route], "speed_kph": round(v.speed_kph, 1), "vehicle_type": v.vehicle_type, "x": round(start.x + (end.x - start.x) * ratio, 2), "y": round(start.y + (end.y - start.y) * ratio, 2)})
        signals = []
        for index, node in enumerate(sorted(self.nodes.values(), key=lambda item: str(item.id))):
            if getattr(node, "has_signal", False):
                phase = (int(self.elapsed_sim_seconds) + index * 13) % 45
                signals.append({"intersection_id": str(node.id), "state": "green" if phase < 30 else "amber" if phase < 34 else "red", "seconds_to_change": (30 - phase if phase < 30 else 34 - phase if phase < 34 else 45 - phase) if self.status == "running" else None})
        return {"city_id": str(self.city_id), "status": self.status, "simulation_speed": self.simulation_speed, "density": self.density, "seed": self.seed, "tick": self.tick, "total_vehicles": len(vehicle_out), "average_speed_kph": round(sum(measured_speeds) / len(measured_speeds), 1) if measured_speeds else None, "congestion_pct": round(congested / len(self.edges) * 100, 1), "closed_road_ids": [str(value) for value in sorted(self.closed, key=str)], "roads": roads, "vehicles": vehicle_out, "signals": signals, "last_optimized_route": self.last_route, "reroutes": self.reroutes}
