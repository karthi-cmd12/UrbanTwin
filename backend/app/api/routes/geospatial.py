"""City-scoped, viewport-limited geographic feature queries."""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.dependencies import get_db

router = APIRouter(prefix="/cities/{city_id}/geospatial", tags=["geospatial"])
DbSession = Annotated[Session, Depends(get_db)]


@router.get("/status")
def get_geospatial_status(city_id: UUID, session: DbSession) -> dict[str, Any]:
    feature_result = session.execute(
        text(
            """SELECT EXISTS(
                   SELECT 1 FROM geographic_features
                   WHERE city_id = :city_id AND feature_type = 'boundary'
               ) AS boundary_available,
               (SELECT count(*) FROM geographic_features
                WHERE city_id = :city_id AND feature_type <> 'boundary') AS feature_count,
               COALESCE((SELECT jsonb_object_agg(feature_type, feature_total) FROM (
                   SELECT feature_type, count(*) AS feature_total
                   FROM geographic_features WHERE city_id = :city_id GROUP BY feature_type
               ) counts), '{}'::jsonb) AS category_counts"""
        ),
        {"city_id": city_id},
    ).mappings().one()
    city_exists = session.execute(text("SELECT 1 FROM cities WHERE id = :id"), {"id": city_id}).scalar_one_or_none()
    if city_exists is None:
        raise HTTPException(status_code=404, detail="City not found")

    jobs = session.execute(
        text(
            """SELECT id, source_dataset, source_url, source_version, snapshot_timestamp,
                      license_name, attribution, status, validation_status, records_read,
                      records_imported, records_rejected, category_counts, validation_errors,
                      created_at, finished_at
               FROM geospatial_import_jobs WHERE city_id = :city_id
               ORDER BY created_at DESC LIMIT 20"""
        ),
        {"city_id": city_id},
    ).mappings().all()
    feature_count = int(feature_result["feature_count"] or 0)
    boundary_available = bool(feature_result["boundary_available"])
    latest_status = jobs[0]["status"] if jobs else "unavailable"
    latest_rejected = int(jobs[0]["records_rejected"] or 0) if jobs else 0
    latest_validation = jobs[0]["validation_status"] if jobs else None
    if not boundary_available:
        data_status = "unavailable"
    elif feature_count == 0:
        data_status = "boundary_only"
    elif latest_status != "succeeded" or latest_validation != "valid" or latest_rejected:
        data_status = "partial"
    else:
        data_status = "available"
    return {
        "city_id": str(city_id),
        "boundary_available": boundary_available,
        "feature_count": feature_count,
        "category_counts": feature_result["category_counts"],
        "data_status": data_status,
        "latest_import_status": latest_status,
        "coverage_completeness": "unknown",
        "import_jobs": [
            {
                **dict(job),
                "id": str(job["id"]),
                "snapshot_timestamp": job["snapshot_timestamp"].isoformat() if job["snapshot_timestamp"] else None,
                "created_at": job["created_at"].isoformat() if job["created_at"] else None,
                "finished_at": job["finished_at"].isoformat() if job["finished_at"] else None,
            }
            for job in jobs
        ],
    }


@router.get("/boundary")
def get_city_boundary(city_id: UUID, session: DbSession) -> dict[str, Any]:
    result = session.execute(
        text(
            """SELECT f.id, f.source_dataset, f.original_tags, f.source_attributes,
                      j.license_name, j.attribution, j.status AS import_status,
                      j.validation_status,
                      ST_AsGeoJSON(f.geometry)::json AS geometry,
                      ST_XMin(f.geometry) AS west, ST_YMin(f.geometry) AS south,
                      ST_XMax(f.geometry) AS east, ST_YMax(f.geometry) AS north
               FROM geographic_features f JOIN geospatial_import_jobs j
                 ON j.city_id = f.city_id AND j.id = f.import_job_id
                AND j.source_dataset = f.source_dataset
               WHERE f.city_id = :city_id AND f.feature_type = 'boundary'
               ORDER BY f.imported_at DESC LIMIT 1"""
        ),
        {"city_id": city_id},
    ).mappings().one_or_none()
    if result is None:
        city_exists = session.execute(text("SELECT 1 FROM cities WHERE id = :id"), {"id": city_id}).scalar_one_or_none()
        if city_exists is None:
            raise HTTPException(status_code=404, detail="City not found")
        raise HTTPException(status_code=404, detail="No geographic boundary is registered for this city")
    return {
        "type": "Feature",
        "id": str(result["id"]),
        "geometry": result["geometry"],
        "bbox": [result["west"], result["south"], result["east"], result["north"]],
        "properties": {
            "source_dataset": result["source_dataset"],
            "tags": result["original_tags"],
            "attributes": result["source_attributes"],
            "license_name": result["license_name"],
            "attribution": result["attribution"],
            "import_status": result["import_status"],
            "validation_status": result["validation_status"],
        },
    }


@router.get("/features")
def get_viewport_features(
    city_id: UUID,
    session: DbSession,
    bbox: Annotated[str, Query(description="west,south,east,north in EPSG:4326")],
    feature_types: Annotated[list[str] | None, Query(alias="type")] = None,
    limit: Annotated[int, Query(ge=1, le=5000)] = 2000,
    simplify: Annotated[float, Query(ge=0, le=0.01)] = 0.00005,
) -> dict[str, Any]:
    try:
        west, south, east, north = (float(value) for value in bbox.split(","))
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail="bbox must contain four comma-separated numbers") from exc
    if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
        raise HTTPException(status_code=422, detail="bbox must be an ordered WGS84 extent")

    query = text(
        """WITH viewport AS (
               SELECT ST_MakeEnvelope(:west, :south, :east, :north, 4326) AS geom
           ), selected AS (
               SELECT f.id, f.import_job_id, f.feature_type, f.osm_element_type, f.osm_element_id,
                      f.source_version, f.imported_at,
                      f.source_dataset, f.original_tags, f.source_attributes,
                      j.source_url, j.license_name, j.attribution, j.snapshot_timestamp,
                      f.source_height_m, f.source_height_raw, f.estimated_height_m,
                      f.height_estimation_method, f.height_uncertainty_m,
                      ST_AsGeoJSON(ST_SimplifyPreserveTopology(f.geometry, :simplify))::json AS geometry
               FROM geographic_features f
               JOIN geospatial_import_jobs j
                 ON j.city_id = f.city_id AND j.id = f.import_job_id
                AND j.source_dataset = f.source_dataset
               CROSS JOIN viewport v
               WHERE f.city_id = :city_id
                 AND f.geometry && v.geom AND ST_Intersects(f.geometry, v.geom)
                 AND (cardinality(CAST(:feature_types AS text[])) = 0 OR f.feature_type = ANY(CAST(:feature_types AS text[])))
               ORDER BY f.feature_type, f.id
               LIMIT :limit
           )
           SELECT COALESCE(json_agg(json_build_object(
               'type', 'Feature', 'id', id,
               'geometry', geometry,
               'properties', json_build_object(
                   'import_job_id', import_job_id, 'source_version', source_version,
                   'imported_at', imported_at, 'source_url', source_url,
                   'license_name', license_name, 'attribution', attribution,
                   'snapshot_timestamp', snapshot_timestamp,
                   'feature_type', feature_type, 'osm_element_type', osm_element_type,
                   'osm_element_id', osm_element_id, 'source_dataset', source_dataset,
                   'tags', original_tags, 'attributes', source_attributes,
                   'source_height_m', source_height_m, 'source_height_raw', source_height_raw,
                   'estimated_height_m', estimated_height_m,
                   'height_estimation_method', height_estimation_method,
                   'height_uncertainty_m', height_uncertainty_m
               )
           )), '[]'::json) AS features,
           (SELECT count(*) FROM selected) AS returned_count
           FROM selected"""
    )
    types = feature_types or []
    if any(value not in {"building", "road", "green_space", "waterway", "water_body", "boundary", "public_facility", "other"} for value in types):
        raise HTTPException(status_code=422, detail="Unsupported geographic feature type")
    city_exists = session.execute(text("SELECT 1 FROM cities WHERE id = :id"), {"id": city_id}).scalar_one_or_none()
    if city_exists is None:
        raise HTTPException(status_code=404, detail="City not found")
    result = session.execute(
        query,
        {
            "west": west, "south": south, "east": east, "north": north,
            "city_id": city_id, "feature_types": types, "limit": limit, "simplify": simplify,
        },
    ).mappings().one()
    return {
        "type": "FeatureCollection",
        "city_id": str(city_id),
        "features": result["features"],
        "returned_count": result["returned_count"],
        "limit": limit,
        "truncated": result["returned_count"] == limit,
        "display_simplification_degrees": simplify,
    }
