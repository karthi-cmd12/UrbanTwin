# UrbanTwin

**Simulate. Predict. Optimize.**

UrbanTwin is a multi-city smart city digital twin platform that combines interactive city visualization with simulation and infrastructure management.

The platform currently includes:

- **Digital City:** Interactive 2D and 3D city visualization with geographic feature layers.
- **Traffic Management:** Traffic simulation, road closures, congestion monitoring, and route optimization using A* and Dijkstra algorithms.
- **Energy Management:** Electricity demand simulation, transformer balancing, asset failures, and grid interruption scenarios.
- **Water Management:** Water distribution simulation, reservoir monitoring, pipeline networks, leakage, and failure scenarios.
- **Disaster Management:** Synthetic flood and fire scenarios, incident management, emergency-unit dispatch, and evacuation route planning.
- **Multi-city Architecture:** City-scoped APIs, geographic data management, and configurable module capabilities.
- **Geospatial Foundation:** PostGIS-backed geographic features, source provenance, and validated import workflows.

### Current Demonstration Scope

Nexora City is the included fictional demonstration city. Its infrastructure and operational simulations use synthetic data and illustrative models, not verified real-world sensor feeds or live municipal systems.

The application supports a multi-city architecture, but additional real-world geographic cities have not yet been imported. Greater Chennai Corporation data is planned for a future stage, subject to obtaining an authoritative boundary and appropriate reuse permissions.

Traffic, energy, water, and disaster simulation states are primarily process-local and reset when the backend restarts. Their model assumptions and limitations are documented in the relevant sections below.

**Project goal:** Build an extensible digital twin platform for exploring city infrastructure, understanding interconnected urban systems, and experimenting with simulation-based planning.
## Requirements
- Node.js 20.19+ or 22.12+
- Python 3.11+
- Docker Desktop with Docker Compose (for PostgreSQL)

## Configure environment
From the repository root, run `Copy-Item .env.example .env` and set a local `POSTGRES_PASSWORD`. Keep `.env` private; it is ignored by Git. `DATABASE_URL` must use the same username/password/database and point to `localhost:5432` when running the API on the host.

## Start PostgreSQL
```powershell
docker compose up -d db
```

The database image is PostgreSQL 17 with PostGIS 3.7. Existing Nexora simulation coordinates and tables are preserved. Back up an existing PostgreSQL volume before changing the database image, and keep the PostgreSQL major version and volume mount path unchanged. The first geospatial migration enables the `postgis` extension and creates new tables/indexes; it does not rewrite seeded city data. If the database role used by Alembic is not a PostgreSQL superuser, a DBA must enable PostGIS once with `CREATE EXTENSION IF NOT EXISTS postgis;` before applying that migration. Never remove the `postgres_data` volume as part of this upgrade.

## Run the backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
alembic upgrade head
python -m app.seed
uvicorn app.main:app --reload
```
API docs: `http://localhost:8000/docs`. `GET /api/v1/health` reports API and database connectivity. The API can start without PostgreSQL, but health reports degraded and database operations/migrations need PostgreSQL.

The seed command creates 14 connected intersections, 20 road segments, 24 buildings, 7 signalized intersections, 6 electricity/water assets, and 11 provisioned sensor locations. It can be run repeatedly; an existing `nexora-city` is left unchanged. City map and dashboard endpoints are under `/api/v1/cities`.

## Geospatial data foundation
Alembic revision `0003_geospatial_foundation` adds optional geographic-center metadata to `cities`, plus `geospatial_import_jobs` and `geographic_features`. Geographic feature geometry is stored in WGS84 longitude/latitude (SRID 4326) with a GiST index; city/type and import-job lookup indexes are also created. This geometry does not replace or reinterpret the existing local-meter `x/y` values used by Nexora simulations. Feature rows preserve dataset and OSM element identity, original tags/attributes, version and import time. Building height fields distinguish sourced height values from estimates and require an estimation method for an estimate; uncertainty and confidence can be recorded separately.

Each feature references an import job through a composite `(city_id, import_job_id)` foreign key, so a feature cannot be attached to another city's import. The OSM identity is unique within a city and source dataset. Import jobs retain source URL/version/snapshot, CRS, license, attribution, validation state/errors, and record counts. OSM data has Open Database License (ODbL) obligations; import workflows preserve attribution and source geometry.

Apply the additive migration after installing the backend extras and starting PostgreSQL:
```powershell
cd backend
python -m pip install -e ".[dev]"
alembic upgrade head
```

The downgrade retains the PostGIS extension. It refuses to drop the geospatial tables while any import job or feature rows exist, to avoid silently deleting imported data. Export/archive those records explicitly before choosing a data-removal migration path.

Traffic simulation state is shared by API requests within a single backend process and is intentionally transient; restarting the API resets vehicle positions, closures, and routes. The city graph remains PostgreSQL-backed and is not modified by simulation. Run one Uvicorn worker when operating the in-memory simulator. The Traffic page can start, pause, resume, and stop the model, adjust demand and time scale, close/reopen roads, and compare an A* route against a Dijkstra baseline. While active, the overview and Digital City subscribe to the same traffic snapshot and refresh at a bounded interval.

Energy simulation uses saved power utility assets (substations and transformers) and their linked sensor identities. Capacity ratings are illustrative backend model parameters because the existing utility schema has no rated-capacity fields. District demand follows a seeded daily profile on an accelerated simulation clock. Energy state, failures, grid interruption state, and charts are held in process memory; restart resets the simulation and does not write or alter utility asset or sensor records. Use one Uvicorn worker. The Energy page supports demand/speed configuration, transformer balancing recommendations, asset failure/restoration, and grid interruption/recovery. Digital City shows energy asset health indicators from the same runtime state.

Water distribution uses city-scoped treatment, reservoir, and pump assets selected by type. The existing Nexora simulation remains deterministic; city-local asset codes are supported. Pipeline geometry is a modeled network anchored to those saved assets and the selected city's center; pipe capacities, reservoir sizing, pressure, and leakage are illustrative backend parameters because these measurements are not stored in the current database schema. District demand, supply, storage, leaks, and failures are connected by a deterministic flow model with bounded pipeline capacity and alternate district routes. State is held in process memory and restarts reset the simulation; failures and repairs do not modify persisted utility asset status or sensor records. Use one Uvicorn worker.

## Run the frontend
In another terminal:
```powershell
cd frontend
npm install
npm run dev
```
Vite serves `http://localhost:5173`. The API base URL defaults to `http://localhost:8000/api/v1` and can be changed with `VITE_API_BASE_URL`.

## Checks
```powershell
cd frontend; npm run build
cd ..\backend; python -m pytest
```

## Layout
- `frontend/`: React, TypeScript, Vite, Tailwind, routing, command-center shell.
- `backend/`: FastAPI, settings, SQLAlchemy, health endpoint, Alembic, tests.
- `docker-compose.yml`: local PostgreSQL with persistent volume and health check.

## Multi-city capabilities and geographic viewers

The selector is populated from `GET /api/v1/cities`; it has no fixed city list. Geographic features use city-scoped PostGIS records in EPSG:4326, while existing synthetic operations keep their own city-local meter coordinates. City responses expose separate `geographic_2d`, `geographic_3d`, `traffic_simulation`, `energy_simulation`, `water_simulation`, `disaster_simulation`, `analytics`, `scenarios`, and `live_data` statuses. Legacy module aliases are retained for existing clients. `live_connected` is never inferred from inventory; the current system has no verified live provider.

`cities.capability_config` (Alembic `0007_city_capability_config`) is an optional JSON object. Example keys are `traffic_simulation`, `energy_simulation`, `water_simulation`, `disaster_simulation`, `geographic_2d`, `geographic_3d`, `analytics`, and `scenarios`; entries accept a status string or an object such as `{"status":"simulated","reason":"Synthetic model configured"}`. Simulation engines initialize only for `simulated` status, except existing records without an override continue using their legacy `is_simulated` behavior for Nexora. A real geography city is not opted into synthetic simulation merely by being registered. Applying the migration is required before using capability overrides:

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
alembic current
alembic upgrade head
alembic current
```

The geographic APIs are `GET /api/v1/cities/{city_id}/geospatial/status`, `/boundary`, and `/features?bbox=west,south,east,north&type=road&type=building&limit=2000&simplify=0.00005`. Feature responses are bounded by a maximum limit of 5,000; zoomed viewports should be requested progressively. Both geographic viewers use these same source records, city-specific boundary bounds, and bounded viewport caches. The 3D view projects WGS84 positions into a local meter frame, batches geometry into spatial chunks, and disposes generated Three.js geometry when chunks change. A truncated viewport is explicitly indicated and is not a complete-coverage claim.

The importer is installed with the import extra and an `osmium-tool` executable:

```powershell
cd backend
python -m pip install -e ".[import,dev]"
urbantwin-geodata --help
urbantwin-geodata boundary --geojson data/geospatial/chennai/gcc_boundary.geojson --manifest data/geospatial/chennai/gcc_boundary_manifest.json
urbantwin-geodata download --url https://download.geofabrik.de/asia/india/southern-zone-latest.osm.pbf --output data/geospatial/cache/southern-zone-latest.osm.pbf --checksum <provider-checksum> --algorithm md5
urbantwin-geodata import --city-slug <registered-city-slug> --boundary <approved-boundary.geojson> --manifest <approved-boundary-manifest.json> --pbf data/geospatial/cache/southern-zone-latest.osm.pbf --category all --dry-run
urbantwin-geodata import --city-slug <registered-city-slug> --boundary <approved-boundary.geojson> --manifest <approved-boundary-manifest.json> --pbf data/geospatial/cache/southern-zone-latest.osm.pbf --category all
urbantwin-geodata status --city-slug <registered-city-slug>
```

The schema gate accepts Alembic revision `0005_import_category_counts` and valid descendants, but rejects missing, unrelated, or older schema revisions. Dry-run validates and streams a local PBF without opening a database session. Real imports require a registered city and a validated boundary manifest. Repeated imports upsert by city, source dataset, and OSM element identity. Never use `--dry-run` output as persisted data.

### Chennai import gate

Chennai is not registered or imported. `backend/data/geospatial/chennai/README.md` documents the OSM relation 1766358 comparison: it is not identical to the GCC reference, and the GCC service does not expose a clear reuse license. Do not use the candidate relation as the city clipping boundary. The importer requires an authoritative complete GCC boundary, explicit usable license and license URL or written reuse authorization, attribution, retrieval/source CRS, documented transformation to valid EPSG:4326 GeoJSON, verified authority, and complete-coverage validation. Once authorized, place the boundary GeoJSON and provenance manifest in the Chennai data directory, validate them with `urbantwin-geodata boundary`, register with `register-city`, then perform a PBF dry-run before import. No regional PBF download is needed for current checks.

## Final verification commands

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\ruff.exe check .
.\.venv\Scripts\alembic.exe heads
.\.venv\Scripts\alembic.exe history
cd ..\frontend
npm test
npm run build # includes TypeScript project checks (tsc -b)
```

Frontend automated spatial tests exercise projection, source geometry paths, holes and multipolygons, height provenance, LOD, chunk disposal, cancellation, viewport cache eviction, city/view switching, and empty/error states. Synthetic feature fixtures measure renderer behavior only; they are not real city performance measurements. Production-scale performance still requires representative licensed city data and a supported browser/GPU session.

## Phase 1 endpoints
- `GET /api/v1/cities`
- `GET /api/v1/cities/{city_id}`
- `GET /api/v1/cities/{city_id}/map`
- `GET /api/v1/cities/{city_id}/dashboard`

## Traffic endpoints
- `GET /api/v1/cities/{city_id}/traffic` (aggregate state)
- `GET /api/v1/cities/{city_id}/traffic/statistics`
- `GET /api/v1/cities/{city_id}/traffic/vehicles`
- `GET /api/v1/cities/{city_id}/traffic/roads/{road_id}`
- `POST /api/v1/cities/{city_id}/traffic/simulation/start`
- `POST /api/v1/cities/{city_id}/traffic/simulation/pause`, `/resume`, `/stop`
- `PATCH /api/v1/cities/{city_id}/traffic/simulation/config`
- `POST /api/v1/cities/{city_id}/traffic/roads/{road_id}/close` and `/reopen`
- `POST /api/v1/cities/{city_id}/traffic/routes`

The route planner supports Dijkstra and A* using estimated travel time weighted by road congestion and posted speed; closed edges are excluded from optimized routes.

## Energy endpoints
- `GET /api/v1/cities/{city_id}/energy` (current dashboard and shared state)
- `GET /api/v1/cities/{city_id}/energy/statistics`
- `GET /api/v1/cities/{city_id}/energy/assets`
- `GET /api/v1/cities/{city_id}/energy/simulation`
- `POST /api/v1/cities/{city_id}/energy/simulation/start`, `/pause`, `/resume`, `/stop`
- `PATCH /api/v1/cities/{city_id}/energy/simulation/config`
- `POST /api/v1/cities/{city_id}/energy/optimization`
- `POST /api/v1/cities/{city_id}/energy/assets/{asset_id}/failure` and `/restore`
- `POST /api/v1/cities/{city_id}/energy/grid/interruption` and `/restore`

## Water endpoints
- `GET /api/v1/cities/{city_id}/water` (current distribution snapshot)
- `GET /api/v1/cities/{city_id}/water/statistics`, `/assets`, `/pipelines`, and `/simulation`
- `POST /api/v1/cities/{city_id}/water/simulation/start`, `/pause`, `/resume`, `/stop`
- `PATCH /api/v1/cities/{city_id}/water/simulation/config`
- `POST /api/v1/cities/{city_id}/water/optimization` (advisory only)
- `POST /api/v1/cities/{city_id}/water/pipelines/{pipeline_id}/leak`, `/rupture`, `/isolate`, `/repair`, and `/failure`
- `POST /api/v1/cities/{city_id}/water/assets/{asset_id}/failure` and `/restore`
- `POST /api/v1/cities/{city_id}/water/grid/interruption` and `/restore`

## Manually verify Phase 3
1. Start PostgreSQL, then apply migrations and seed the city using the backend commands above.
2. Start FastAPI and Vite in separate terminals.
3. Open `http://localhost:5173/energy`, start the simulation, and adjust demand intensity to see the demand/supply history and transformer loading update.
4. Raise demand to create overload conditions, run the load-balancing recommendation, then fail/restore a transformer or trigger/restore a grid interruption. Check district supply and affected-district indicators.
5. Open `/digital-city` in the same browser session to inspect energy asset load/health markers alongside the Phase 2 traffic overlays.

## Manually verify Phase 4
1. Start PostgreSQL, apply migrations, and seed Nexora City as described above. Confirm the stored utility assets include U004, U005, U006 and sensor links before opening water management.
2. Open `http://localhost:5173/water`; check that the treatment plant, reservoir, pump, districts, and modeled pipes load from the API-backed state.
3. Start the water simulation and observe the retained demand/delivery samples and reservoir balance update. Adjust demand and speed while it is running.
4. Request a distribution recommendation and confirm it is labeled advisory and the current snapshot remains unchanged.
5. Select a pipeline to simulate a leak, isolate or fail the segment, then repair it. Try an asset failure and power interruption and restore them after observing affected supply.
6. Open `/digital-city` to toggle the water network layer and inspect water asset and pipeline runtime values in the object inspector.

## Phase 5 Â· Disaster and emergency management
The disaster module loads Nexora Cityâ€™s persisted roads, intersections, buildings, utility assets, and their coordinates. It adds a deterministic, process-local flood/fire scenario engine, incident ledger, impact assessment, synthetic response fleet, safe-zone definitions, and evacuation routing using the existing Dijkstra/A* road graph. Disaster reads observe current traffic closures and congestion without advancing the Traffic simulation. Energy and Water records are inspected for spatial exposure; their runtime states are not changed.

There are no database migrations or new tables in Phase 5. Incidents, flood state, evacuation route recommendations, and fleet assignments reset when the backend restarts. Run one Uvicorn worker so requests share the same simulation state.

### Model limitations
- Flood susceptibility/elevation, runoff and drainage parameters, flood depth, and road passability are illustrative synthetic assumptions. They are not based on surveyed terrain, drainage, weather, or a hydraulic solver.
- Fire radius, spread, and containment progression are illustrative and are not a validated fire-spread model.
- Assembly points and their capacity are generated from existing intersections. Occupancy remains zero because resident movement is not simulated.
- Emergency units are deterministic synthetic vehicles. No population or casualty counts are estimated.
- Evacuation and dispatch routes are simulated planning recommendations. They are not certified safety instructions.

### Create scenarios and plan routes
After starting PostgreSQL, applying the existing migrations, and seeding the city, run FastAPI and the frontend as described above. Use the city ID returned from `GET /api/v1/cities` (the configured Nexora City ID is `aa0ea325-34b9-421e-bbe1-6dfdc7aacdb4`).

Open `/disaster-simulation` to choose a Light, Moderate, Heavy, or Extreme rainfall profile, adjust intensity/duration/simulation speed, and start or pause the model. The **Create flood incident** action records an active flood and starts its clock. In the Fire panel, choose a stored building, severity, and scenario duration, then create the incident. Use the incident table to filter and inspect incidents, change status (including containment/resolution), and dispatch a compatible available response unit. A unit advances to the scene on modeled ticks; complete an arrived response to send the unit back to its home intersection.

The evacuation planner requires a saved origin intersection and an available safe zone. Select A* or Dijkstra and calculate routes. Results explicitly show when hazard closures or traffic closures leave no valid route. Active route recommendations appear on Digital City until they are removed by scenario restart or backend restart.

### Phase 5 API
- `GET /api/v1/cities/{city_id}/disasters` and `/statistics`
- `GET /api/v1/cities/{city_id}/disasters/incidents` with optional `incident_type`, `severity`, and `status` filters
- `GET /api/v1/cities/{city_id}/disasters/zones`, `/simulation`, and `/emergency-units`
- `POST /api/v1/cities/{city_id}/disasters/simulation/start`, `/pause`, `/resume`, `/stop`
- `PATCH /api/v1/cities/{city_id}/disasters/simulation/config`
- `POST /api/v1/cities/{city_id}/disasters/flood` and `/fire`
- `POST /api/v1/cities/{city_id}/disasters/incidents` and `/incidents/{incident_id}/status`
- `POST /api/v1/cities/{city_id}/disasters/evacuation/routes`
- `POST /api/v1/cities/{city_id}/disasters/emergency-units/dispatch`
- `POST /api/v1/cities/{city_id}/disasters/emergency-units/{unit_id}/complete`

Example flood request:
```json
{
  "scenario": "extreme",
  "rainfall_intensity_mm_h": 150,
  "rainfall_duration_h": 4
}
```

Example fire request (use a real `building_id` from the city map response):
```json
{
  "building_id": "<building UUID>",
  "severity": "HIGH",
  "duration_minutes": 30
}
```

For route planning, pass an existing `origin_intersection_id`, a returned `safe_zone_id`, and `algorithm` (`astar` or `dijkstra`). Dispatch by passing an active `incident_id`; compatible available unit types are selected automatically unless specific `unit_ids` are requested.

### Digital City layers
Open `/digital-city`, open **Layers**, and toggle Flood depth and severity, Fire incidents and radius, Safe zones and evacuation, and Emergency units and routes. Hazard-affected buildings, roads, and utilities are highlighted with the existing traffic, energy, and water layers; click a rendered object to inspect its simulated state and related data. Routes are removed when a new hazard or traffic closure makes them invalid. The 2D fallback supports these layers and object inspection when WebGL is unavailable.

### Phase 5 checks
```powershell
cd backend; python -m pytest -q; python -m ruff check app tests; alembic history
cd ..\frontend; npm run build
```

