"""Create the fictional, deterministic Nexora City demonstration dataset."""

from math import hypot

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.session import SessionLocal
from app.models import Building, City, Intersection, RoadSegment, Sensor, UtilityAsset

ROWS = 4
COLS = 4
OMITTED_INTERSECTIONS = {(0, 0), (3, 3)}
SIGNAL_NODES = {"N12", "N13", "N22", "N23", "N32", "N33", "N42"}


def intersection_data() -> list[dict[str, object]]:
    return [
        {
            "code": f"N{row + 1}{col + 1}",
            "name": f"Nexora {('North', 'Central', 'South', 'Harbor')[row]} {('West', 'Midwest', 'Mideast', 'East')[col]} Junction",
            "x": float(col * 300),
            "y": float(row * 240),
            "has_traffic_signal": f"N{row + 1}{col + 1}" in SIGNAL_NODES,
            "grid": (row, col),
        }
        for row in range(ROWS)
        for col in range(COLS)
        if (row, col) not in OMITTED_INTERSECTIONS
    ]


def road_data(nodes: list[dict[str, object]]) -> list[dict[str, object]]:
    by_grid = {node["grid"]: node for node in nodes}
    data: list[dict[str, object]] = []
    for row in range(ROWS):
        for col in range(COLS):
            for neighbor in ((row, col + 1), (row + 1, col)):
                if (row, col) not in by_grid or neighbor not in by_grid:
                    continue
                start, end = by_grid[(row, col)], by_grid[neighbor]
                dx = float(end["x"]) - float(start["x"])
                dy = float(end["y"]) - float(start["y"])
                horizontal = dy == 0
                corridor = row == 1 if horizontal else col == 1
                index = len(data) + 1
                data.append({
                    "code": f"R{index:03}",
                    "name": ("Aurora Avenue" if horizontal else "Meridian Boulevard") if corridor else ("Canal Street" if horizontal else "Foundry Road"),
                    "start_code": start["code"],
                    "end_code": end["code"],
                    "length_m": hypot(dx, dy),
                    "speed_limit_kph": 50 if corridor else 35,
                    "lanes": 4 if corridor else 2,
                })
    return data


BUILDING_NAMES = [
    ("residential", "Cedar Court"), ("commercial", "Nexora Exchange"),
    ("residential", "Harbor View Homes"), ("educational", "Northstar Academy"),
    ("commercial", "Meridian Market"), ("residential", "Willow Residences"),
    ("hospital", "Nexora General Hospital"), ("residential", "Garden Row"),
    ("industrial", "Harbor Fabrication Works"), ("commercial", "Civic Centre"),
    ("residential", "Parkline Apartments"), ("educational", "Technical Institute"),
    ("commercial", "Canal Retail Hall"), ("residential", "Maple House"),
    ("industrial", "Eastside Materials Depot"), ("residential", "Foundry Lofts"),
    ("educational", "Riverside Primary School"), ("commercial", "Beacon Offices"),
    ("residential", "Elm Gardens"), ("hospital", "Harbor Care Clinic"),
    ("commercial", "West Quay Offices"), ("educational", "Nexora Science Campus"),
    ("industrial", "District Logistics Yard"), ("residential", "Bayview Terraces"),
]


def building_data() -> list[dict[str, object]]:
    return [
        {
            "code": f"B{index:03}", "category": category, "name": name,
            "x": float(55 + (index % 4) * 265), "y": float(38 + (index // 4) * 110),
            "floors": {"residential": 5, "commercial": 8, "industrial": 2, "hospital": 6, "educational": 3}[category],
            "footprint_width_m": 52.0 if category in {"industrial", "hospital"} else 38.0,
            "footprint_depth_m": 42.0 if category in {"industrial", "hospital"} else 30.0,
        }
        for index, (category, name) in enumerate(BUILDING_NAMES)
    ]


UTILITY_DATA = [
    {"code": "U001", "name": "Nexora East Substation", "asset_type": "substation", "x": 820.0, "y": 615.0},
    {"code": "U002", "name": "Central Grid Transformer", "asset_type": "transformer", "x": 485.0, "y": 355.0},
    {"code": "U003", "name": "West District Transformer", "asset_type": "transformer", "x": 75.0, "y": 365.0},
    {"code": "U004", "name": "Nexora Waterworks", "asset_type": "water_treatment", "x": 95.0, "y": 625.0},
    {"code": "U005", "name": "Harbor Reservoir", "asset_type": "reservoir", "x": 815.0, "y": 105.0},
    {"code": "U006", "name": "Central Pressure Pump", "asset_type": "pump_station", "x": 475.0, "y": 595.0},
]


def is_connected(nodes: list[dict[str, object]], roads: list[dict[str, object]]) -> bool:
    if not nodes:
        return False
    adjacency = {str(node["code"]): set() for node in nodes}
    for road in roads:
        start, end = str(road["start_code"]), str(road["end_code"])
        if start not in adjacency or end not in adjacency or start == end:
            return False
        adjacency[start].add(end)
        adjacency[end].add(start)
    visited = set()
    pending = [next(iter(adjacency))]
    while pending:
        node = pending.pop()
        if node in visited:
            continue
        visited.add(node)
        pending.extend(adjacency[node] - visited)
    return len(visited) == len(adjacency)


def seed_city(session: Session) -> City:
    existing = session.scalar(select(City).where(City.slug == "nexora-city"))
    if existing is not None:
        return existing

    nodes = intersection_data()
    roads = road_data(nodes)
    if len(nodes) != 14 or not is_connected(nodes, roads):
        raise ValueError("Nexora City road network must contain 14 connected intersections")

    city = City(
        slug="nexora-city",
        name="Nexora City",
        description="A fictional, compact demonstration city with connected roads and provisioned infrastructure assets.",
        coordinate_system="city-local meters",
        center_x=450.0,
        center_y=360.0,
        is_simulated=True,
    )
    session.add(city)
    session.flush()

    intersections = {
        str(item["code"]): Intersection(city=city, **{key: value for key, value in item.items() if key != "grid"})
        for item in nodes
    }
    session.add_all(intersections.values())
    session.flush()

    session.add_all([
        RoadSegment(
            city=city,
            start_intersection=intersections[str(item["start_code"])],
            end_intersection=intersections[str(item["end_code"])],
            **{key: value for key, value in item.items() if key not in {"start_code", "end_code"}},
        )
        for item in roads
    ])
    session.add_all([Building(city=city, **item) for item in building_data()])
    assets = {str(item["code"]): UtilityAsset(city=city, status="operational", **item) for item in UTILITY_DATA}
    session.add_all(assets.values())
    session.flush()

    sensors = [
        Sensor(city=city, asset=asset, code=f"S-{code}", name=f"{asset.name} status sensor", sensor_type="asset_status", x=asset.x, y=asset.y)
        for code, asset in assets.items()
    ]
    for index, road in enumerate(roads[::4], start=1):
        start, end = intersections[str(road["start_code"])], intersections[str(road["end_code"])]
        sensors.append(Sensor(
            city=city, code=f"S-ROAD-{index:02}", name=f"{road['name']} road monitor", sensor_type="road_counter",
            x=(start.x + end.x) / 2, y=(start.y + end.y) / 2, status="provisioned",
        ))
    session.add_all(sensors)
    session.flush()
    return city


def main() -> None:
    with SessionLocal() as session:
        try:
            city = seed_city(session)
            session.commit()
            print(f"Nexora City ready: {city.id}")
        except Exception:
            session.rollback()
            raise


if __name__ == "__main__":
    main()
