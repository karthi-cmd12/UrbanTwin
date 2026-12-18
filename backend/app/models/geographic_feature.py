import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from geoalchemy2 import Geometry
from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    Text,
    UniqueConstraint,
    and_,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, foreign, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models.city import City

from app.models.geospatial_import import GeospatialImportJob

JSONDocument = JSON().with_variant(JSONB(), "postgresql")


class GeographicFeature(Base):
    """An imported geographic feature, distinct from local simulation assets."""

    __tablename__ = "geographic_features"
    __table_args__ = (
        ForeignKeyConstraint(
            ["city_id", "import_job_id", "source_dataset"],
            ["geospatial_import_jobs.city_id", "geospatial_import_jobs.id", "geospatial_import_jobs.source_dataset"],
            name="fk_geo_features_city_import_source",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "city_id", "source_dataset", "osm_element_type", "osm_element_id",
            name="uq_geo_features_city_osm_element",
        ),
        CheckConstraint(
            "feature_type IN ('building', 'road', 'green_space', 'waterway', 'water_body', 'boundary', 'public_facility', 'other')",
            name="ck_geo_features_feature_type",
        ),
        CheckConstraint(
            "(osm_element_type IS NULL AND osm_element_id IS NULL) OR "
            "(osm_element_type IN ('node', 'way', 'relation') AND osm_element_id > 0)",
            name="ck_geo_features_osm_identity",
        ),
        CheckConstraint("source_height_m IS NULL OR source_height_m > 0", name="ck_geo_features_source_height_positive"),
        CheckConstraint("estimated_height_m IS NULL OR estimated_height_m > 0", name="ck_geo_features_estimated_height_positive"),
        CheckConstraint(
            "estimated_height_m IS NULL OR height_estimation_method IS NOT NULL",
            name="ck_geo_features_estimate_method_required",
        ),
        CheckConstraint("height_uncertainty_m IS NULL OR height_uncertainty_m >= 0", name="ck_geo_features_height_uncertainty_nonnegative"),
        CheckConstraint(
            "height_confidence IS NULL OR (height_confidence >= 0 AND height_confidence <= 1)",
            name="ck_geo_features_height_confidence_range",
        ),
        CheckConstraint("ST_IsValid(geometry)", name="ck_geo_features_geometry_valid"),
        CheckConstraint("NOT ST_IsEmpty(geometry)", name="ck_geo_features_geometry_not_empty"),
        CheckConstraint(
            "ST_XMin(geometry) >= -180 AND ST_XMax(geometry) <= 180 AND "
            "ST_YMin(geometry) >= -90 AND ST_YMax(geometry) <= 90",
            name="ck_geo_features_wgs84_coordinate_bounds",
        ),
        CheckConstraint(
            "(feature_type IN ('building', 'green_space', 'water_body', 'boundary') AND "
            "GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON')) OR "
            "(feature_type IN ('road', 'waterway') AND "
            "GeometryType(geometry) IN ('LINESTRING', 'MULTILINESTRING')) OR "
            "(feature_type IN ('public_facility', 'other'))",
            name="ck_geo_features_geometry_matches_type",
        ),
        Index("ix_geographic_features_geometry", "geometry", postgresql_using="gist"),
        Index("ix_geographic_features_city_type", "city_id", "feature_type"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    city_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("cities.id", ondelete="RESTRICT"), nullable=False
    )
    import_job_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    feature_type: Mapped[str] = mapped_column(String(24), nullable=False)
    source_dataset: Mapped[str] = mapped_column(String(120), nullable=False)
    osm_element_type: Mapped[str | None] = mapped_column(String(10))
    osm_element_id: Mapped[int | None] = mapped_column(BigInteger)
    source_version: Mapped[str | None] = mapped_column(String(160))
    source_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    original_tags: Mapped[dict[str, Any]] = mapped_column(
        JSONDocument, default=dict, server_default=text("'{}'"), nullable=False
    )
    source_attributes: Mapped[dict[str, Any]] = mapped_column(
        JSONDocument, default=dict, server_default=text("'{}'"), nullable=False
    )
    geometry: Mapped[Any] = mapped_column(
        Geometry(geometry_type="GEOMETRY", srid=4326, dimension=2, spatial_index=False), nullable=False
    )
    # Original source geometry is retained independently from the city-clipped display geometry.
    source_geometry: Mapped[Any | None] = mapped_column(
        Geometry(geometry_type="GEOMETRY", srid=4326, dimension=2, spatial_index=False)
    )
    source_height_m: Mapped[float | None] = mapped_column()
    source_height_raw: Mapped[str | None] = mapped_column(String(120))
    estimated_height_m: Mapped[float | None] = mapped_column()
    height_estimation_method: Mapped[str | None] = mapped_column(Text)
    height_uncertainty_m: Mapped[float | None] = mapped_column()
    height_confidence: Mapped[float | None] = mapped_column()
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    city: Mapped["City"] = relationship(back_populates="geographic_features")
    import_job: Mapped["GeospatialImportJob"] = relationship(
        back_populates="features",
        primaryjoin=lambda: and_(
            GeospatialImportJob.city_id == GeographicFeature.city_id,
            GeospatialImportJob.id == foreign(GeographicFeature.import_job_id),
            GeospatialImportJob.source_dataset == GeographicFeature.source_dataset,
        ),
    )

    @property
    def height_is_estimated(self) -> bool:
        """Keep derived height values distinguishable from sourced measurements."""
        return self.source_height_m is None and self.estimated_height_m is not None
