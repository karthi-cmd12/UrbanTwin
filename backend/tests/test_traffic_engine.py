from uuid import UUID

from app.traffic import service as traffic_service
from app.traffic.engine import TrafficEngine
from app.traffic.routing import Edge, Node, find_route


def graph():
    a, b, c, d = [UUID(int=value) for value in range(1, 5)]
    e1, e2, e3, e4, e5 = [UUID(int=value) for value in range(11, 16)]
    nodes = {a: Node(a, 0, 0, True), b: Node(b, 100, 0), c: Node(c, 200, 0), d: Node(d, 100, 100)}
    edges = {
        e1: Edge(e1, "A", a, b, 100, 36, 2), e2: Edge(e2, "B", b, c, 100, 36, 2),
        e3: Edge(e3, "C", a, d, 140, 36, 2), e4: Edge(e4, "D", d, c, 140, 36, 2),
        e5: Edge(e5, "E", b, d, 100, 36, 1),
    }
    return a, b, c, d, nodes, edges


def test_routes_use_shortest_time_and_avoid_closed_roads():
    a, _, c, _, nodes, edges = graph()
    direct = find_route(nodes, edges, a, c, algorithm="dijkstra")
    alternative = find_route(nodes, edges, a, c, {UUID(int=12)}, algorithm="astar")
    assert direct and alternative
    assert direct.road_ids == [UUID(int=11), UUID(int=12)]
    assert UUID(int=12) not in alternative.road_ids
    assert alternative.road_ids == [UUID(int=13), UUID(int=14)]


def test_disaster_reader_observes_traffic_conditions_without_advancing_engine(monkeypatch):
    _, _, _, _, nodes, edges = graph()
    city_id = UUID(int=98)
    engine = TrafficEngine(city_id, nodes, edges)
    engine.start(density=0.8, seed=13)
    engine.close_road(UUID(int=12))
    before = engine.snapshot()
    monkeypatch.setattr(traffic_service, "_engines", {city_id: engine})
    closed, congestion = traffic_service.current_traffic_conditions(city_id)
    after = engine.snapshot()
    assert UUID(int=12) in closed
    assert set(congestion) == set(edges)
    assert before["tick"] == after["tick"]
    assert before["vehicles"] == after["vehicles"]
    assert traffic_service.current_traffic_conditions(UUID(int=97)) == (set(), {})


def test_vehicle_generation_movement_and_repeatability():
    _, _, _, _, nodes, edges = graph()
    city = UUID(int=99)
    one, two = TrafficEngine(city, nodes, edges), TrafficEngine(city, nodes, edges)
    one.start(density=0.8, seed=7)
    two.start(density=0.8, seed=7)
    snap_one, snap_two = one.snapshot(), two.snapshot()
    assert snap_one["total_vehicles"] > 0
    assert [v["current_road_id"] for v in snap_one["vehicles"]] == [v["current_road_id"] for v in snap_two["vehicles"]]
    assert len({v["id"] for v in snap_one["vehicles"]}) == len(snap_one["vehicles"])
    old = snap_one["vehicles"][0]
    one.advance(8)
    new = next((v for v in one.snapshot()["vehicles"] if v["id"] == old["id"]), None)
    assert new is not None
    assert (new["x"], new["y"]) != (old["x"], old["y"])
    assert any(v["current_road_id"] in {str(edge.id) for edge in edges.values()} for v in one.snapshot()["vehicles"])


def test_conditions_signals_closure_and_reopen():
    a, _, c, _, nodes, edges = graph()
    engine = TrafficEngine(UUID(int=99), nodes, edges)
    engine.start(density=1, seed=4)
    snapshot = engine.snapshot()
    assert len(snapshot["roads"]) == len(edges)
    assert all(0 <= road["congestion_pct"] <= 100 for road in snapshot["roads"])
    assert snapshot["signals"][0]["state"] in {"green", "amber", "red"}
    first_signal = snapshot["signals"][0]["state"]
    engine.advance(32)
    assert engine.snapshot()["signals"][0]["state"] != first_signal
    closed = UUID(int=12)
    engine.close_road(closed)
    assert closed in engine.closed
    route = engine.route(a, c)
    assert str(closed) not in route["optimized"]["road_ids"]
    engine.reopen_road(closed)
    assert closed not in engine.closed
