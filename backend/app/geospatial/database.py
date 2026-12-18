"""Transactional batched writes with city-scoped OSM idempotency."""

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from geoalchemy2.shape import from_shape
from shapely import from_wkb
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.geospatial.boundary import ValidatedBoundary
from app.geospatial.pipeline import FeatureRecord
from app.models import City, GeographicFeature, GeospatialImportJob


class ImportWriter:
    def __init__(self, session: Session, city: City, job: GeospatialImportJob):
        self.session = session
        self.city = city
        self.job = job
        self.imported = 0
        self.rejected = 0

    def write_batch(self, records: list[FeatureRecord]) -> None:
        rows: list[dict[str, Any]] = []
        for record in records:
            rows.append({
                "id": uuid4(), "city_id": self.city.id, "import_job_id": self.job.id,
                "feature_type": record.feature_type, "source_dataset": self.job.source_dataset,
                "osm_element_type": record.element_type, "osm_element_id": record.element_id,
                "source_version": record.source_version, "original_tags": record.tags,
                "source_attributes": record.attributes,
                "source_geometry": from_shape(from_wkb(record.source_wkb), srid=4326),
                "geometry": from_shape(from_wkb(record.clipped_wkb), srid=4326),
                "source_height_m": record.source_height_m, "source_height_raw": record.source_height_raw,
                "estimated_height_m": record.estimated_height_m,
                "height_estimation_method": record.height_estimation_method,
                "height_uncertainty_m": record.height_uncertainty_m,
                "height_confidence": record.height_confidence,
            })
        if not rows:
            return
        statement = insert(GeographicFeature).values(rows)
        statement = statement.on_conflict_do_update(
            constraint="uq_geo_features_city_osm_element",
            set_={column: getattr(statement.excluded, column) for column in (
                "import_job_id", "feature_type", "source_version", "original_tags", "source_attributes",
                "source_geometry", "geometry", "source_height_m", "source_height_raw", "estimated_height_m",
                "height_estimation_method", "height_uncertainty_m", "height_confidence",
            )},
        )
        self.session.execute(statement)
        self.imported += len(rows)
        self.job.records_read += len(records)
        self.job.records_imported += len(rows)
        self.session.commit()


def register_geographic_city(session: Session, slug: str, name: str, boundary_path: str,
                             boundary: ValidatedBoundary) -> tuple[City, bool]:
    """Register one real city and its boundary; an existing city is never overwritten."""
    import hashlib
    from pathlib import Path

    city = session.scalar(select(City).where(City.slug == slug))
    source_hash = hashlib.sha256(Path(boundary_path).read_bytes()).hexdigest()
    dataset = f"gcc-boundary-{source_hash[:16]}"
    if city is not None:
        existing = session.scalar(select(GeographicFeature).where(
            GeographicFeature.city_id == city.id,
            GeographicFeature.feature_type == "boundary",
            GeographicFeature.source_dataset == dataset,
        ))
        if existing is not None:
            return city, False
        raise ValueError(f"City slug '{slug}' already exists without this validated boundary; no records were changed.")

    point = boundary.geometry.representative_point()
    city = City(
        slug=slug, name=name, description="Geographic city boundary registered from a validated external dataset.",
        coordinate_system="local meters (simulation not configured)", center_x=0.0, center_y=0.0,
        is_simulated=False, geographic_center_latitude=point.y, geographic_center_longitude=point.x,
        geographic_crs_srid=4326,
    )
    session.add(city)
    session.flush()
    manifest = boundary.manifest
    source_srid = int(str(manifest["source_crs"]).upper().replace("EPSG:", ""))
    job = GeospatialImportJob(
        id=uuid4(), city_id=city.id, source_dataset=dataset,
        source_url=manifest["source_url"], source_version=source_hash,
        snapshot_timestamp=datetime.fromisoformat(str(manifest["retrieved_at"])),
        source_crs_srid=source_srid, target_crs_srid=4326,
        license_name=manifest["license_name"], attribution=manifest["attribution"],
        status="succeeded", validation_status="valid", records_read=1, records_imported=1,
        category_counts={"boundary": 1}, finished_at=datetime.now(UTC),
    )
    session.add(job)
    session.flush()
    feature = GeographicFeature(
        id=uuid4(), city_id=city.id, import_job_id=job.id, feature_type="boundary",
        source_dataset=dataset, source_version=str(manifest.get("source_version") or source_hash),
        original_tags={}, source_attributes={
            "source_name": manifest["source_name"], "source_url": manifest["source_url"],
            "retrieved_at": manifest["retrieved_at"], "license_name": manifest["license_name"],
            "license_url": manifest["license_url"], "source_crs": manifest["source_crs"],
            "target_crs": "EPSG:4326", "transformation": manifest["transformation"],
            "coverage": manifest["coverage"], "authority_verified": True,
        },
        source_geometry=from_shape(boundary.geometry, srid=4326),
        geometry=from_shape(boundary.geometry, srid=4326),
    )
    session.add(feature)
    session.commit()
    session.refresh(city)
    return city, True


def begin_job(session: Session, city_slug: str, dataset: str, source_url: str, checksum: str) -> tuple[City, GeospatialImportJob]:
    city = session.scalar(select(City).where(City.slug == city_slug))
    if city is None:
        raise ValueError(f"City slug '{city_slug}' is not registered. Register a real city boundary before importing.")
    existing = session.scalar(
        select(GeospatialImportJob).where(
            GeospatialImportJob.city_id == city.id,
            GeospatialImportJob.source_dataset == dataset,
            GeospatialImportJob.status.in_(["running", "failed", "partial"]),
        ).order_by(GeospatialImportJob.created_at.desc())
    )
    if existing is not None:
        if existing.source_version and existing.source_version != checksum:
            raise ValueError("The existing import job dataset name points to a different PBF checksum.")
        job = existing
        job.status = "running"
        job.started_at = datetime.now(UTC)
        job.finished_at = None
        job.validation_status = "valid"
        job.validation_errors = []
        job.records_read = 0
        job.records_imported = 0
        job.records_rejected = 0
        job.category_counts = {}
    else:
        job = GeospatialImportJob(
            id=uuid4(), city_id=city.id, source_dataset=dataset, source_url=source_url,
            source_version=checksum, license_name="Open Data Commons Open Database License (ODbL) 1.0",
            attribution="© OpenStreetMap contributors; data from Geofabrik Southern Zone extract",
            status="running", validation_status="valid", started_at=datetime.now(UTC),
            source_crs_srid=4326, target_crs_srid=4326,
        )
        session.add(job)
    session.commit()
    session.refresh(job)
    return city, job


def finish_job(session: Session, job: GeospatialImportJob, *, success: bool, errors: list[dict[str, str]],
               category_counts: dict[str, int] | None = None, rejected: int = 0) -> None:
    job.status = "succeeded" if success else ("partial" if job.records_imported else "failed")
    job.validation_status = "valid" if success else "partial"
    job.validation_errors = errors[:100]
    job.category_counts = category_counts or {}
    job.records_rejected = rejected
    job.finished_at = datetime.now(UTC)
    session.commit()
