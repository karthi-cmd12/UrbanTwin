from __future__ import annotations

import heapq
from dataclasses import dataclass
from math import hypot
from uuid import UUID


@dataclass(frozen=True)
class Node:
    id: UUID
    x: float
    y: float
    has_signal: bool = False


@dataclass(frozen=True)
class Edge:
    id: UUID
    code: str
    start: UUID
    end: UUID
    length_m: float
    speed_limit_kph: float
    lanes: int


@dataclass(frozen=True)
class Route:
    intersection_ids: list[UUID]
    road_ids: list[UUID]
    distance_m: float
    travel_time_s: float


def find_route(
    nodes: dict[UUID, Node], edges: dict[UUID, Edge], origin: UUID, destination: UUID,
    closed: set[UUID] | None = None, congestion: dict[UUID, float] | None = None,
    algorithm: str = "astar",
) -> Route | None:
    if origin not in nodes or destination not in nodes:
        return None
    if origin == destination:
        return Route([origin], [], 0.0, 0.0)
    closed, congestion = closed or set(), congestion or {}
    adjacency: dict[UUID, list[tuple[UUID, Edge]]] = {key: [] for key in nodes}
    max_speed = max((edge.speed_limit_kph for edge in edges.values()), default=1) / 3.6
    for edge in edges.values():
        if edge.id not in closed and edge.start in nodes and edge.end in nodes:
            adjacency[edge.start].append((edge.end, edge))
            adjacency[edge.end].append((edge.start, edge))

    def heuristic(node_id: UUID) -> float:
        if algorithm != "astar":
            return 0.0
        a, b = nodes[node_id], nodes[destination]
        return hypot(a.x - b.x, a.y - b.y) / max_speed

    queue: list[tuple[float, float, str, UUID]] = [(heuristic(origin), 0.0, str(origin), origin)]
    costs = {origin: 0.0}
    previous: dict[UUID, tuple[UUID, Edge]] = {}
    while queue:
        _, cost, _, current = heapq.heappop(queue)
        if cost != costs.get(current):
            continue
        if current == destination:
            break
        for neighbor, edge in adjacency[current]:
            congestion_factor = max(0.25, 1.0 - 0.72 * min(1.0, congestion.get(edge.id, 0.0)))
            travel = edge.length_m / (edge.speed_limit_kph / 3.6 * congestion_factor)
            candidate = cost + travel
            if candidate < costs.get(neighbor, float("inf")):
                costs[neighbor] = candidate
                previous[neighbor] = current, edge
                heapq.heappush(queue, (candidate + heuristic(neighbor), candidate, str(neighbor), neighbor))
    if destination not in costs:
        return None
    path_nodes, path_edges = [destination], []
    cursor = destination
    while cursor != origin:
        parent, edge = previous[cursor]
        path_nodes.append(parent)
        path_edges.append(edge)
        cursor = parent
    path_nodes.reverse()
    path_edges.reverse()
    distance = sum(edge.length_m for edge in path_edges)
    return Route(path_nodes, [edge.id for edge in path_edges], distance, costs[destination])
