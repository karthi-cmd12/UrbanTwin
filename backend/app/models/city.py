import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    Integer,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models import (
        Building,
        GeographicFeature,
        GeospatialImportJob,
        Intersection,
        RoadSegment,
        Sensor,
        UtilityAsset,
    )


class City(Base):
    __tablename__ = "cities"
    __table_args__ = (
        UniqueConstraint("slug", name="uq_cities_slug"),
        CheckConstraint(
            "(geographic_center_latitude IS NULL AND geographic_center_longitude IS NULL) OR "
            "(geographic_center_latitude IS NOT NULL AND geographic_center_longitude IS NOT NULL AND "
            "geographic_center_latitude BETWEEN -90 AND 90 AND "
            "geographic_center_longitude BETWEEN -180 AND 180)",
            name="ck_cities_geographic_center",
        ),
        CheckConstraint(
            "geographic_crs_srid IS NULL OR geographic_crs_srid > 0",
            name="ck_cities_geographic_crs_srid_positive",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(80), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    administrative_region: Mapped[str | None] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(String(500), nullable=False)
    coordinate_system: Mapped[str] = mapped_column(String(80), default="local meters", nullable=False)
    center_x: Mapped[float] = mapped_column(Float, nullable=False)
    center_y: Mapped[float] = mapped_column(Float, nullable=False)
    is_simulated: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Geographic metadata is separate from the local-meter x/y simulation model.
    geographic_center_latitude: Mapped[float | None] = mapped_column(Float)
    geographic_center_longitude: Mapped[float | None] = mapped_column(Float)
    geographic_crs_srid: Mapped[int | None] = mapped_column(Integer)
    # Explicit, city-specific capability overrides. Missing keys use conservative defaults.
    capability_config: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    intersections: Mapped[list["Intersection"]] = relationship(back_populates="city", cascade="all, delete-orphan", lazy="selectin")
    roads: Mapped[list["RoadSegment"]] = relationship(back_populates="city", cascade="all, delete-orphan", lazy="selectin")
    buildings: Mapped[list["Building"]] = relationship(back_populates="city", cascade="all, delete-orphan", lazy="selectin")
    utility_assets: Mapped[list["UtilityAsset"]] = relationship(back_populates="city", cascade="all, delete-orphan", lazy="selectin")
    sensors: Mapped[list["Sensor"]] = relationship(back_populates="city", cascade="all, delete-orphan", lazy="selectin")
    # Geographic datasets can be large; only load them explicitly in spatial endpoints.
    geospatial_import_jobs: Mapped[list["GeospatialImportJob"]] = relationship(back_populates="city", lazy="raise")
    geographic_features: Mapped[list["GeographicFeature"]] = relationship(back_populates="city", lazy="raise")
