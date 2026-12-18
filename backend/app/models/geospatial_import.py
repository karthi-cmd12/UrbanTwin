import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models.city import City
    from app.models.geographic_feature import GeographicFeature

JSONDocument = JSON().with_variant(JSONB(), "postgresql")


class GeospatialImportJob(Base):
    """A provenance record for one city-scoped source-data import attempt."""

    __tablename__ = "geospatial_import_jobs"
    __table_args__ = (
        UniqueConstraint("city_id", "id", name="uq_geo_import_jobs_city_id"),
        UniqueConstraint("city_id", "id", "source_dataset", name="uq_geo_import_jobs_city_source"),
        CheckConstraint(
            "status IN ('pending', 'running', 'succeeded', 'partial', 'failed')",
            name="ck_geo_import_jobs_status",
        ),
        CheckConstraint(
            "validation_status IN ('pending', 'valid', 'invalid', 'partial')",
            name="ck_geo_import_jobs_validation_status",
        ),
        CheckConstraint("source_crs_srid IS NULL OR source_crs_srid > 0", name="ck_geo_import_source_srid"),
        CheckConstraint("target_crs_srid IS NULL OR target_crs_srid > 0", name="ck_geo_import_target_srid"),
        CheckConstraint(
            "records_read >= 0 AND records_imported >= 0 AND records_rejected >= 0",
            name="ck_geo_import_job_counts_nonnegative",
        ),
        CheckConstraint("finished_at IS NULL OR started_at IS NULL OR finished_at >= started_at", name="ck_geo_import_job_times"),
        Index("ix_geo_import_jobs_city_status", "city_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    city_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("cities.id", ondelete="RESTRICT"), nullable=False
    )
    source_dataset: Mapped[str] = mapped_column(String(120), nullable=False)
    source_url: Mapped[str | None] = mapped_column(Text)
    source_version: Mapped[str | None] = mapped_column(String(160))
    snapshot_timestamp: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    source_crs_srid: Mapped[int | None] = mapped_column(Integer)
    target_crs_srid: Mapped[int | None] = mapped_column(Integer)
    license_name: Mapped[str] = mapped_column(String(160), nullable=False)
    attribution: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)
    validation_status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)
    validation_errors: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONDocument, default=list, server_default=text("'[]'"), nullable=False
    )
    category_counts: Mapped[dict[str, int]] = mapped_column(
        JSONDocument, default=dict, server_default=text("'{}'"), nullable=False
    )
    records_read: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    records_imported: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    records_rejected: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    city: Mapped["City"] = relationship(back_populates="geospatial_import_jobs")
    features: Mapped[list["GeographicFeature"]] = relationship(
        back_populates="import_job",
        primaryjoin=(
            "and_(GeospatialImportJob.city_id == GeographicFeature.city_id, "
            "GeospatialImportJob.id == foreign(GeographicFeature.import_job_id), "
            "GeospatialImportJob.source_dataset == GeographicFeature.source_dataset)"
        ),
    )
