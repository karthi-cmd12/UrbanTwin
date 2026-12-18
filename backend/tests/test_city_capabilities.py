from types import SimpleNamespace
from uuid import uuid4

from app.disasters import service as disaster_service
from app.energy import service as energy_service
from app.services.city_service import city_capabilities, list_cities, synthetic_module_enabled
from app.traffic import service as traffic_service
from app.water import service as water_service


def test_city_capabilities_are_derived_per_city_inventory_and_simulation_flag():
    road = object()
    node_a, node_b = object(), object()
    assets = [
        SimpleNamespace(asset_type="substation"), SimpleNamespace(asset_type="transformer"),
        SimpleNamespace(asset_type="water_treatment"), SimpleNamespace(asset_type="reservoir"),
        SimpleNamespace(asset_type="pump_station"),
    ]
    demo_city = SimpleNamespace(is_simulated=True, roads=[road], intersections=[node_a, node_b], utility_assets=assets)
    real_city = SimpleNamespace(is_simulated=False, roads=[road], intersections=[node_a, node_b], utility_assets=assets)

    demo = city_capabilities(demo_city)
    real = city_capabilities(real_city)
    assert all((demo.traffic.available, demo.energy.available, demo.water.available, demo.disasters.available))
    assert all(not capability.available for capability in (real.traffic, real.energy, real.water, real.disasters))
    assert demo.traffic.mode == "synthetic_simulation"
    assert not demo.traffic.live_feed_connected
    assert real.analytics.available and real.analytics.mode == "inventory_only"


def test_empty_network_city_exposes_no_simulation_capabilities():
    city = SimpleNamespace(
        is_simulated=True, roads=[], intersections=[], utility_assets=[], buildings=[],
        capability_config={"scenarios": "simulated", "analytics": "available"},
    )
    capabilities = city_capabilities(city)
    assert not capabilities.traffic.available
    assert not capabilities.disasters.available
    assert not capabilities.energy.available
    assert not capabilities.water.available
    assert not capabilities.scenarios.available
    assert capabilities.scenarios.status == "not_configured"
    assert not capabilities.analytics.available


def test_explicit_city_capabilities_are_independent_and_live_requires_provider():
    city = SimpleNamespace(
        is_simulated=False,
        roads=[object()], intersections=[object(), object()],
        utility_assets=[SimpleNamespace(asset_type="substation"), SimpleNamespace(asset_type="transformer")],
        buildings=[], capability_config={
            "traffic_simulation": {"status": "simulated", "reason": "Synthetic routing is configured."},
            "energy_simulation": {"status": "unavailable", "reason": "Awaiting network calibration."},
            "geographic_2d": {"status": "available", "reason": "Imported boundary and roads."},
            "live_data": {"status": "live_connected", "reason": "Unverified declaration."},
        },
    )
    capabilities = city_capabilities(city, {"boundary": 1, "road": 4})
    assert capabilities.traffic_simulation.status == "simulated"
    assert capabilities.energy_simulation.status == "unavailable"
    assert capabilities.geographic_2d.status == "available"
    assert capabilities.geographic_3d.status == "partially_available"
    assert capabilities.live_data.status == "not_configured"
    assert synthetic_module_enabled(city, "traffic")
    assert not synthetic_module_enabled(city, "energy")

    city.capability_config["geographic_2d"] = {"status": "available", "reason": "Declaration without a boundary."}
    assert city_capabilities(city, {}).geographic_2d.status == "unavailable"


def test_city_list_returns_all_registered_cities_with_city_specific_capabilities():
    demo = SimpleNamespace(id=uuid4(), slug="demo", name="Demo", description="Synthetic", is_simulated=True,
                           administrative_region=None, geographic_center_latitude=None,
                           geographic_center_longitude=None, geographic_crs_srid=None,
                           roads=[object()], intersections=[object(), object()], utility_assets=[])
    geographic = SimpleNamespace(id=uuid4(), slug="coast", name="Coast City", description="Imported geography", is_simulated=False,
                                 administrative_region="Coastal Region", geographic_center_latitude=10.0,
                                 geographic_center_longitude=80.0, geographic_crs_srid=4326,
                                 roads=[], intersections=[], utility_assets=[])

    class Session:
        def scalars(self, _statement):
            return SimpleNamespace(all=lambda: [demo, geographic])

        def execute(self, _statement):
            class Result:
                def all(self):
                    return []
            return Result()

    cities = list_cities(Session())
    by_name = {city.name: city for city in cities}
    assert set(by_name) == {"Coast City", "Demo"}
    assert by_name["Coast City"].capabilities.traffic.available is False
    assert by_name["Demo"].capabilities.traffic.available is True
    assert by_name["Coast City"].capabilities.traffic_simulation.status == "unavailable"
    assert all(not capability["live_feed_connected"] for city in cities for capability in city.capabilities.model_dump().values())


def test_real_geographic_city_cannot_initialize_synthetic_module_engines():
    city = SimpleNamespace(
        id=uuid4(), is_simulated=False, roads=[], intersections=[], utility_assets=[],
        sensors=[], buildings=[], center_x=0.0, center_y=0.0,
    )

    class Session:
        def scalar(self, _statement):
            return city

    session = Session()
    assert traffic_service.engine_for_city(session, city.id) is None
    assert energy_service.engine_for_city(session, city.id) is None
    assert water_service.engine_for_city(session, city.id) is None
    assert disaster_service.engine_for_city(session, city.id) is None


def test_process_local_simulation_engines_keep_state_isolated_by_city_id():
    def simulation_city(city_id):
        nodes = [SimpleNamespace(id=uuid4(), x=index * 100.0, y=0.0, has_traffic_signal=False) for index in range(4)]
        roads = [SimpleNamespace(
            id=uuid4(), code=f"R{index}", start_intersection_id=nodes[index].id,
            end_intersection_id=nodes[index + 1].id, length_m=100.0,
            speed_limit_kph=40, lanes=2,
        ) for index in range(3)]
        assets = [
            SimpleNamespace(id=uuid4(), code=f"{city_id.hex[:3]}-PLANT", name="Plant", asset_type="water_treatment", x=0.0, y=0.0, status="operational"),
            SimpleNamespace(id=uuid4(), code=f"{city_id.hex[:3]}-STORAGE", name="Storage", asset_type="reservoir", x=100.0, y=0.0, status="operational"),
            SimpleNamespace(id=uuid4(), code=f"{city_id.hex[:3]}-PUMP", name="Pump", asset_type="pump_station", x=200.0, y=0.0, status="operational"),
            SimpleNamespace(id=uuid4(), code=f"{city_id.hex[:3]}-SOURCE", name="Source", asset_type="substation", x=0.0, y=100.0, status="operational"),
            SimpleNamespace(id=uuid4(), code=f"{city_id.hex[:3]}-XFMR", name="Transformer", asset_type="transformer", x=100.0, y=100.0, status="operational"),
        ]
        return SimpleNamespace(
            id=city_id, is_simulated=True, intersections=nodes, roads=roads, utility_assets=assets,
            buildings=[], sensors=[], center_x=150.0, center_y=50.0,
        )

    city_a, city_b = simulation_city(uuid4()), simulation_city(uuid4())

    class Session:
        def __init__(self, city):
            self.city = city

        def scalar(self, _statement):
            return self.city

    traffic_a = traffic_service.engine_for_city(Session(city_a), city_a.id)
    traffic_b = traffic_service.engine_for_city(Session(city_b), city_b.id)
    energy_a = energy_service.engine_for_city(Session(city_a), city_a.id)
    energy_b = energy_service.engine_for_city(Session(city_b), city_b.id)
    water_a = water_service.engine_for_city(Session(city_a), city_a.id)
    water_b = water_service.engine_for_city(Session(city_b), city_b.id)
    disaster_a = disaster_service.engine_for_city(Session(city_a), city_a.id)
    disaster_b = disaster_service.engine_for_city(Session(city_b), city_b.id)

    assert all((traffic_a, traffic_b, energy_a, energy_b, water_a, water_b, disaster_a, disaster_b))
    traffic_a.start(0.8)
    energy_a.start(1.4)
    water_a.start(1.4)
    disaster_a.start("heavy", 80, 2)
    for left, right in ((traffic_a, traffic_b), (energy_a, energy_b), (water_a, water_b), (disaster_a, disaster_b)):
        assert left.city_id == city_a.id and right.city_id == city_b.id
        assert left.snapshot()["status"] == "running"
        assert right.snapshot()["status"] == "stopped"


def test_energy_seed_capacity_codes_are_scoped_to_nexora_only():
    city_id = uuid4()
    assets = [
        SimpleNamespace(id=uuid4(), code="U001", name="Substation", asset_type="substation", x=0, y=0, status="operational"),
        SimpleNamespace(id=uuid4(), code="U002", name="Transformer", asset_type="transformer", x=10, y=0, status="operational"),
    ]
    city = SimpleNamespace(
        id=city_id, slug="another-city", is_simulated=True, utility_assets=assets, sensors=[],
        center_x=0.0, center_y=0.0,
    )

    class Session:
        def scalar(self, _statement):
            return city

    engine = energy_service.engine_for_city(Session(), city_id)
    assert engine is not None
    state = {asset["code"]: asset for asset in engine.snapshot()["assets"]}
    assert state["U001"]["capacity_kw"] == 9_000
    assert state["U002"]["capacity_kw"] == 4_000
