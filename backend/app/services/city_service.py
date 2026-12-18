from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.models import City, GeographicFeature, RoadSegment
from app.schemas.city import (
    BuildingOut,
    CapabilityStatus,
    CityCapabilities,
    CityDashboardOut,
    CityMapOut,
    CityOut,
    CitySummary,
    DashboardMetrics,
    IntersectionOut,
    RoadSegmentOut,
    SensorOut,
    SystemStatus,
    UtilityAssetOut,
)


def list_cities(session: Session) -> list[CitySummary]:
    cities = session.scalars(
        select(City).options(
            selectinload(City.intersections), selectinload(City.roads),
            selectinload(City.utility_assets),
        ).order_by(City.name)
    ).all()
    feature_counts = _feature_counts(session)
    return [
        CitySummary(
            id=city.id, slug=city.slug, name=city.name, description=city.description,
            administrative_region=city.administrative_region,
            is_simulated=city.is_simulated,
            geographic_center_latitude=city.geographic_center_latitude,
            geographic_center_longitude=city.geographic_center_longitude,
            geographic_crs_srid=city.geographic_crs_srid,
            capabilities=city_capabilities(city, feature_counts.get(city.id)),
        )
        for city in cities
    ]


def _capability_status(state: str, reason: str) -> CapabilityStatus:
    allowed = {"available", "unavailable", "partially_available", "simulated", "live_connected", "not_configured"}
    if state not in allowed:
        state, reason = "not_configured", "The stored capability configuration has an unsupported status."
    return CapabilityStatus(
        status=state,
        available=state in {"available", "simulated", "live_connected"},
        mode="synthetic_simulation" if state == "simulated" else "inventory_only" if state in {"available", "partially_available"} else "unavailable",
        reason=reason,
        live_feed_connected=state == "live_connected",
    )


def _configured(city: City, key: str, default: tuple[str, str]) -> tuple[str, str]:
    entry = (getattr(city, "capability_config", None) or {}).get(key)
    if isinstance(entry, str):
        return ("not_configured", "No verified live provider is connected.") if entry == "live_connected" else (entry, "Configured for this city.")
    if isinstance(entry, dict):
        state = str(entry.get("status", default[0]))
        if state == "live_connected":
            return "not_configured", "No verified live provider is connected."
        return state, str(entry.get("reason", default[1]))
    return default


def synthetic_module_enabled(city: City, module: str) -> bool:
    """Only a configured synthetic status or the legacy demo flag enables an engine."""
    key = f"{module}_simulation"
    configured = (getattr(city, "capability_config", None) or {}).get(key)
    if configured is not None:
        state = configured.get("status") if isinstance(configured, dict) else configured
        return state == "simulated"
    return bool(city.is_simulated)


def city_capabilities(city: City, feature_counts: dict[str, int] | None = None) -> CityCapabilities:
    feature_counts = feature_counts or {}
    roads = getattr(city, "roads", ()) or ()
    intersections = getattr(city, "intersections", ()) or ()
    buildings = getattr(city, "buildings", ()) or ()
    utility_assets = getattr(city, "utility_assets", ()) or ()
    road_network = bool(roads and len(intersections) >= 2)
    power_types = {asset.asset_type for asset in utility_assets} & {"substation", "transformer"}
    water_types = {asset.asset_type for asset in utility_assets} & {"water_treatment", "reservoir", "pump_station"}
    has_boundary = feature_counts.get("boundary", 0) > 0
    has_geo_features = sum(feature_counts.values()) > feature_counts.get("boundary", 0)
    has_buildings = feature_counts.get("building", 0) > 0
    geo2d_default = ("available", "Boundary and geographic features are registered.") if has_boundary and has_geo_features else ("partially_available", "Boundary is registered but feature coverage is incomplete.") if has_boundary else ("unavailable", "No geographic boundary is registered.")
    geo3d_default = ("available", "Boundary and building footprints are registered.") if has_boundary and has_buildings else ("partially_available", "A boundary or building footprints are missing.") if has_boundary or has_buildings else ("unavailable", "No geographic 3D dataset is registered.")

    requirements = {
        "traffic_simulation": (road_network, "Synthetic traffic requires stored roads and at least two intersections."),
        "energy_simulation": ({"substation", "transformer"}.issubset(power_types), "Synthetic energy requires a substation and transformer."),
        "water_simulation": ({"water_treatment", "reservoir", "pump_station"}.issubset(water_types), "Synthetic water requires treatment, reservoir, and pump assets."),
        "disaster_simulation": (road_network, "Disaster simulation requires stored roads and at least two intersections."),
    }
    modules: dict[str, CapabilityStatus] = {}
    for key, (ready, missing_reason) in requirements.items():
        configured = (getattr(city, "capability_config", None) or {}).get(key)
        if not ready:
            modules[key] = _capability_status("unavailable", missing_reason)
        elif synthetic_module_enabled(city, key.removesuffix("_simulation")):
            modules[key] = _capability_status("simulated", "City-scoped synthetic simulation is configured; no live feed is implied.")
        elif configured is None:
            modules[key] = _capability_status("not_configured", "No simulation runtime is configured for this city.")
        else:
            state, reason = _configured(city, key, ("not_configured", "Not configured."))
            if state in {"available", "live_connected"}:
                state, reason = "not_configured", "No compatible synthetic runtime or verified live provider is connected."
            modules[key] = _capability_status(state, reason)

    has_inventory = bool(feature_counts or roads or buildings or utility_assets)
    analytics_default = ("available", "Inventory and geographic records are available for summary.") if has_inventory else ("partially_available", "Analytics is available, but this city has no imported inventory yet.")
    analytics_configured = _configured(city, "analytics", analytics_default)
    if not has_inventory and analytics_configured[0] not in {"unavailable", "not_configured"}:
        analytics_configured = analytics_default
    analytics = _capability_status(*analytics_configured)
    scenario_default = ("simulated", "Scenarios can run against configured city simulation modules.") if any(item.status == "simulated" for item in modules.values()) else ("not_configured", "No scenario simulation is configured for this city.")
    scenarios_configured = _configured(city, "scenarios", scenario_default)
    if scenario_default[0] == "not_configured" and scenarios_configured[0] not in {"unavailable", "not_configured"} or scenario_default[0] == "simulated" and scenarios_configured[0] not in {"unavailable", "not_configured", "partially_available"}:
        scenarios_configured = scenario_default
    scenarios = _capability_status(*scenarios_configured)
    # Geographic declarations may restrict use, but never upgrade missing source data.
    def spatial_capability(key: str, evidence: tuple[str, str]) -> CapabilityStatus:
        configured_state, configured_reason = _configured(city, key, evidence)
        if configured_state in {"unavailable", "not_configured"}:
            return _capability_status(configured_state, configured_reason)
        if configured_state == "partially_available" and evidence[0] == "available":
            return _capability_status(configured_state, configured_reason)
        return _capability_status(*evidence)

    geographic_2d = spatial_capability("geographic_2d", geo2d_default)
    geographic_3d = spatial_capability("geographic_3d", geo3d_default)
    # A configuration flag alone is not evidence of a verified external feed.
    live_data = _capability_status("not_configured", "No verified live data provider is connected.")
    return CityCapabilities(
        geographic_2d=geographic_2d, geographic_3d=geographic_3d,
        traffic_simulation=modules["traffic_simulation"], energy_simulation=modules["energy_simulation"],
        water_simulation=modules["water_simulation"], disaster_simulation=modules["disaster_simulation"],
        analytics=analytics, scenarios=scenarios, live_data=live_data,
        traffic=modules["traffic_simulation"], energy=modules["energy_simulation"],
        water=modules["water_simulation"], disasters=modules["disaster_simulation"],
    )


def _feature_counts(session: Session) -> dict[UUID, dict[str, int]]:
    counts: dict[UUID, dict[str, int]] = {}
    rows = session.execute(
        select(GeographicFeature.city_id, GeographicFeature.feature_type, func.count())
        .group_by(GeographicFeature.city_id, GeographicFeature.feature_type)
    ).all()
    for city_id, feature_type, count in rows:
        counts.setdefault(city_id, {})[feature_type] = count
    return counts


def get_city(session: Session, city_id: UUID) -> CityOut | None:
    city = _load_city_model(session, city_id)
    return _city_out(session, city) if city else None


def _city_out(session: Session, city: City) -> CityOut:
    return CityOut.model_validate(city).model_copy(
        update={"capabilities": city_capabilities(city, _feature_counts(session).get(city.id))}
    )


def _load_city_model(session: Session, city_id: UUID) -> City | None:
    query = (
        select(City)
        .where(City.id == city_id)
        .options(
            selectinload(City.intersections),
            selectinload(City.roads).selectinload(RoadSegment.start_intersection),
            selectinload(City.roads).selectinload(RoadSegment.end_intersection),
            selectinload(City.buildings),
            selectinload(City.utility_assets),
            selectinload(City.sensors),
        )
    )
    return session.scalar(query)


def get_city_map(session: Session, city_id: UUID) -> CityMapOut | None:
    city = _load_city_model(session, city_id)
    if city is None:
        return None
    intersections = [IntersectionOut.model_validate(item) for item in sorted(city.intersections, key=lambda item: item.code)]
    roads = [
        RoadSegmentOut(
            id=road.id,
            code=road.code,
            name=road.name,
            start_intersection_id=road.start_intersection_id,
            end_intersection_id=road.end_intersection_id,
            length_m=road.length_m,
            speed_limit_kph=road.speed_limit_kph,
            lanes=road.lanes,
            coordinates=[(road.start_intersection.x, road.start_intersection.y), (road.end_intersection.x, road.end_intersection.y)],
        )
        for road in sorted(city.roads, key=lambda item: item.code)
    ]
    return CityMapOut(
        city=_city_out(session, city),
        intersections=intersections,
        roads=roads,
        buildings=[BuildingOut.model_validate(item) for item in sorted(city.buildings, key=lambda item: item.code)],
        signals=[item for item in intersections if item.has_traffic_signal],
        utility_assets=[UtilityAssetOut.model_validate(item) for item in sorted(city.utility_assets, key=lambda item: item.code)],
        sensors=[SensorOut.model_validate(item) for item in sorted(city.sensors, key=lambda item: item.code)],
    )


def get_city_dashboard(session: Session, city_id: UUID) -> CityDashboardOut | None:
    city = _load_city_model(session, city_id)
    if city is None:
        return None
    return build_city_dashboard(city, _feature_counts(session).get(city.id))


def build_city_dashboard(city: City, feature_counts: dict[str, int] | None = None) -> CityDashboardOut:
    energy_types = {"substation", "transformer"}
    water_types = {"water_treatment", "reservoir", "pump_station"}
    metrics = DashboardMetrics(
        total_intersections=len(city.intersections),
        total_road_segments=len(city.roads),
        total_buildings=len(city.buildings),
        average_posted_speed_limit_kph=(sum(road.speed_limit_kph for road in city.roads) / len(city.roads) if city.roads else None),
        energy_infrastructure_assets=sum(asset.asset_type in energy_types for asset in city.utility_assets),
        water_infrastructure_assets=sum(asset.asset_type in water_types for asset in city.utility_assets),
        total_utility_assets=len(city.utility_assets),
        total_sensors=len(city.sensors),
        building_categories={
            category: sum(building.category == category for building in city.buildings)
            for category in ("residential", "commercial", "industrial", "hospital", "educational")
        },
    )
    return CityDashboardOut(
        city=CityOut.model_validate(city).model_copy(update={"capabilities": city_capabilities(city, feature_counts)}),
        metrics=metrics,
        unavailable_metrics=["vehicle_count", "congestion_level", "active_alerts"],
        system_status=SystemStatus(
            data_source="synthetic_seed_data" if city.is_simulated else "city_inventory",
            traffic_model="synthetic_simulation" if city_capabilities(city).traffic.available else "unavailable",
            live_sensor_feed="not_connected",
            alerts="not_implemented",
        ),
    )
