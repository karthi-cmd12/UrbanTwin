from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

from fastapi.testclient import TestClient

from app.api.dependencies import get_db
from app.main import app
from app.models import Building, City, Intersection, RoadSegment, Sensor, UtilityAsset
from app.schemas.city import CityOut, CitySummary
from app.seed import building_data, intersection_data, is_connected, road_data, seed_city
from app.services.city_service import build_city_dashboard


def city_out() -> CityOut:
    return CityOut(
        id=uuid4(), slug="nexora-city", name="Nexora City", description="Fictional test city",
        coordinate_system="city-local meters", center_x=450, center_y=360, is_simulated=True,
        created_at=datetime.now(UTC),
    )


def test_seed_dataset_has_expected_sizes_and_connected_graph() -> None:
    nodes = intersection_data()
    roads = road_data(nodes)
    assert len(nodes) == 14
    assert len(roads) >= 20
    assert len(building_data()) == 24
    assert is_connected(nodes, roads)
    assert len({item["code"] for item in nodes}) == len(nodes)
    assert all(road["length_m"] > 0 and road["speed_limit_kph"] > 0 for road in roads)


def test_seed_is_repeatable_when_city_already_exists() -> None:
    existing = City(
        slug="nexora-city", name="Nexora City", description="seeded", coordinate_system="city-local meters",
        center_x=450, center_y=360, is_simulated=True,
    )
    session = Mock()
    session.scalar.return_value = existing
    assert seed_city(session) is existing
    assert seed_city(session) is existing
    session.add.assert_not_called()
    session.flush.assert_not_called()


def test_dashboard_metrics_are_derived_from_city_objects() -> None:
    city = SimpleNamespace(
        id=uuid4(), slug="nexora-city", name="Nexora City", description="Fictional test city",
        coordinate_system="city-local meters", center_x=450, center_y=360, is_simulated=True,
        created_at=datetime.now(UTC),
        intersections=[object() for _ in range(14)],
        roads=[SimpleNamespace(speed_limit_kph=value) for value in [35, 35, 50, 50]],
        buildings=[SimpleNamespace(category=value) for value in ["residential", "commercial", "hospital"]],
        utility_assets=[SimpleNamespace(asset_type=value) for value in ["substation", "transformer", "reservoir", "pump_station"]],
        sensors=[object() for _ in range(10)],
    )
    dashboard = build_city_dashboard(city)
    assert dashboard.metrics.total_intersections == 14
    assert dashboard.metrics.total_road_segments == 4
    assert dashboard.metrics.total_buildings == 3
    assert dashboard.metrics.average_posted_speed_limit_kph == 42.5
    assert dashboard.metrics.energy_infrastructure_assets == 2
    assert dashboard.metrics.water_infrastructure_assets == 2
    assert dashboard.metrics.building_categories["hospital"] == 1
    assert dashboard.unavailable_metrics == ["vehicle_count", "congestion_level", "active_alerts"]


def test_city_detail_map_and_dashboard_apis_use_orm_city_data() -> None:
    now = datetime.now(UTC)
    city_id = uuid4()
    city = City(
        id=city_id, slug="nexora-city", name="Nexora City", description="Fictional test city",
        coordinate_system="city-local meters", center_x=450, center_y=360, is_simulated=True,
        created_at=now, updated_at=now,
    )
    start = Intersection(id=uuid4(), city=city, code="N12", name="North Junction", x=0, y=0, has_traffic_signal=True)
    end = Intersection(id=uuid4(), city=city, code="N13", name="East Junction", x=300, y=0, has_traffic_signal=False)
    RoadSegment(
        id=uuid4(), city=city, code="R001", name="Aurora Avenue",
        start_intersection_id=start.id, end_intersection_id=end.id,
        start_intersection=start, end_intersection=end,
        length_m=300, speed_limit_kph=50, lanes=4,
    )
    Building(
        id=uuid4(), city=city, code="B001", name="Cedar Court", category="residential",
        x=55, y=38, floors=5, footprint_width_m=38, footprint_depth_m=30,
    )
    asset = UtilityAsset(id=uuid4(), city=city, code="U001", name="East Substation", asset_type="substation", x=820, y=615, status="operational")
    Sensor(
        id=uuid4(), city=city, asset=asset, asset_id=asset.id, code="S001", name="Substation sensor",
        sensor_type="asset_status", x=820, y=615, status="provisioned",
    )

    class SessionStub:
        def scalars(self, statement):
            return SimpleNamespace(all=lambda: [city])

        def execute(self, statement, params=None):
            class Result:
                def all(self):
                    return []

            return Result()

        def get(self, model, object_id):
            return city if model is City and object_id == city.id else None

        def scalar(self, statement):
            return city

    def override_db():
        yield SessionStub()

    app.dependency_overrides[get_db] = override_db
    try:
        client = TestClient(app)
        cities_response = client.get("/api/v1/cities")
        assert cities_response.status_code == 200
        listed_city = cities_response.json()[0]
        assert listed_city["id"] == str(city.id)

        detail = client.get(f"/api/v1/cities/{city.id}")
        city_map = client.get(f"/api/v1/cities/{city.id}/map")
        dashboard_response = client.get(f"/api/v1/cities/{city.id}/dashboard")
        assert detail.status_code == city_map.status_code == dashboard_response.status_code == 200
        assert detail.json()["id"] == city_map.json()["city"]["id"] == dashboard_response.json()["city"]["id"]
        assert city_map.json()["roads"][0]["coordinates"] == [[0, 0], [300, 0]]
        assert city_map.json()["signals"][0]["code"] == "N12"
        assert len(city_map.json()["buildings"]) == len(city_map.json()["utility_assets"]) == len(city_map.json()["sensors"]) == 1
        assert dashboard_response.json()["metrics"]["total_road_segments"] == 1
        assert dashboard_response.json()["metrics"]["energy_infrastructure_assets"] == 1
        assert "total_vehicles" not in dashboard_response.json()["metrics"]
    finally:
        app.dependency_overrides.pop(get_db, None)


def test_city_list_endpoint_serializes_sqlalchemy_city_and_accepts_dicts() -> None:
    city_id = uuid4()
    city = City(
        id=city_id,
        slug="nexora-city",
        name="Nexora City",
        description="Fictional test city",
        coordinate_system="city-local meters",
        center_x=450,
        center_y=360,
        is_simulated=True,
    )
    session = Mock()
    session.scalars.return_value.all.return_value = [city]
    session.execute.return_value.all.return_value = []

    def override_db():
        yield session

    app.dependency_overrides[get_db] = override_db
    try:
        response = TestClient(app).get("/api/v1/cities")
        assert response.status_code == 200
        city_json = response.json()[0]
        assert city_json["id"] == str(city_id)
        assert city_json["slug"] == "nexora-city"
        assert city_json["capabilities"]["traffic_simulation"]["status"] == "unavailable"
        assert city_json["capabilities"]["geographic_2d"]["status"] == "unavailable"
        assert city_json["capabilities"]["live_data"]["status"] == "not_configured"
        assert city_json["capabilities"]["traffic"]["available"] is False
        assert city_json["capabilities"]["analytics"]["available"] is False
    finally:
        app.dependency_overrides.pop(get_db, None)

    assert CitySummary.model_validate({
        "id": city_id,
        "slug": "nexora-city",
        "name": "Nexora City",
        "description": "Fictional test city",
        "is_simulated": True,
    }).id == city_id
