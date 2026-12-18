# Greater Chennai Corporation boundary source

This directory contains a candidate OSM boundary and its comparison notes. It is not currently approved as the import clipping boundary because it differs from the GCC reference layer.

- OSM relation: [1766358](https://www.openstreetmap.org/relation/1766358)
- Retrieved from Nominatim's OSM relation geometry endpoint on 2026-12-17: `https://nominatim.openstreetmap.org/lookup?osm_ids=R1766358&format=geojson&polygon_geojson=1`
- OSM attribution and license: © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright).
- Geometry: Polygon, WGS84 longitude/latitude; the boundary includes an interior ring.
- Extent: longitude 80.1339233–80.3328982, latitude 12.8519771–13.235158.
- SHA-256: `cd671ea0d018424aa581e09eb9f0ccba6d15dc9c33d688eeb869f12b17abb243`.

## Coverage validation

The OSM relation was compared in a local equal-area projection against the union of the three region polygons exposed by the GCC public Region Boundary layer (GCC GIS service layer 6; service CRS EPSG:32644). The polygons overlap at 98.41% Jaccard area; OSM covers 99.58% of the reference union. The symmetric difference is about 1.59%, so these geometries are demonstrably not identical. The official layer was retrieved and used only for validation; it is not redistributed here. Its service does not expose a clear reuse license, and GCC's CDMP publication restricts reproduction of its maps without prior permission.

**Import gate:** the importer refuses to run unless the boundary manifest identifies the validated GCC authority, includes an explicit usable license and license URL, and records the source CRS and validation state. The current OSM relation does not satisfy that GCC-authority gate. Obtain a licensed GCC boundary export or written reuse authorization, then provide its GeoJSON and provenance manifest. Do not use the current OSM relation as a silent substitute.

GCC's 2026 Disaster Management Plan describes the expanded corporation as 426 km² with 15 zones and 200 wards. That published area is coverage context, not a substitute for a validated polygon or a computed GIS area.

## Regional feature source plan

Use Geofabrik's Southern Zone India regional OSM PBF, then spatially extract against the separately validated licensed GCC polygon. This avoids depending on a large Overpass query. The regional PBF is large (approximately 535 MB at validation time); exact size/version must be rechecked when fetched. Preserve its checksum, ODbL attribution and import counts in `geospatial_import_jobs`. Geofabrik extracts omit OSM contributor identity metadata; OSM element IDs and tags remain available. Never infer missing feature geometry or claim a building height as measured when it is estimated.

## Import commands

Install the import extra and `osmium-tool` in the environment that runs the importer. A 535 MB source PBF plus a city extract and database indexes require several GB of free disk. Polygon extraction reads the regional file more than once; total time depends on disk and machine capacity.

```powershell
cd backend
python -m pip install -e '.[import,dev]'
urbantwin-geodata boundary --geojson data/geospatial/chennai/gcc_boundary.geojson --manifest data/geospatial/chennai/gcc_boundary_manifest.json
$md5 = (Invoke-RestMethod https://download.geofabrik.de/asia/india/southern-zone-latest.osm.pbf.md5).Split()[0]
urbantwin-geodata download --url https://download.geofabrik.de/asia/india/southern-zone-latest.osm.pbf --output data/geospatial/cache/southern-zone-latest.osm.pbf --checksum $md5 --algorithm md5
alembic upgrade head
urbantwin-geodata register-city --city-slug chennai-gcc --city-name "Greater Chennai Corporation" --boundary data/geospatial/chennai/gcc_boundary.geojson --manifest data/geospatial/chennai/gcc_boundary_manifest.json
urbantwin-geodata import --city-slug chennai-gcc --boundary data/geospatial/chennai/gcc_boundary.geojson --manifest data/geospatial/chennai/gcc_boundary_manifest.json --pbf data/geospatial/cache/southern-zone-latest.osm.pbf --category all --dry-run
urbantwin-geodata import --city-slug chennai-gcc --boundary data/geospatial/chennai/gcc_boundary.geojson --manifest data/geospatial/chennai/gcc_boundary_manifest.json --pbf data/geospatial/cache/southern-zone-latest.osm.pbf --category all
urbantwin-geodata status --city-slug chennai-gcc
```

Install the `osmium-tool` executable separately (the Python package only provides parsing bindings). The command above deliberately uses the latest source with an MD5 fetched from its checksum file; the resulting import job also records a SHA-256 checksum of the downloaded file.

The current candidate boundary intentionally fails this workflow until a licensed authoritative GCC boundary and manifest are provided. Register only after `alembic upgrade head` and a successful boundary validation. Registration creates a non-simulated city and stores only its sourced boundary; its local simulation coordinate origin is reserved and no synthetic assets are created. Dry-run writes no database data. A repeated import is idempotent on `(city, source snapshot, OSM type, OSM ID)` and resumes a failed/running job by reprocessing safely. Keep PBFs and extracts in the ignored geospatial cache; do not delete database volumes to recover an import.

Sources: [GCC CDMP 2026](https://chennaicorporation.gov.in/gcc/pdf/CDMP%20DIRECTORY%202026.pdf), [GCC GIS boundary service](https://gisgcc.chennaicorporation.gov.in/server/rest/services/GCCPublic/GCC_AdminBoundary/MapServer/6), [OSM relation 1766358](https://www.openstreetmap.org/relation/1766358), [Geofabrik Southern Zone extract](https://download.geofabrik.de/asia/india/southern-zone/index.html).
