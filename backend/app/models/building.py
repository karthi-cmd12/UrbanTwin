import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models import City


class Building(Base):
    __tablename__ = "buildings"
    __table_args__ = (
        UniqueConstraint("city_id", "code", name="uq_building_city_code"),
        CheckConstraint("floors > 0", name="ck_building_floors_positive"),
        CheckConstraint("footprint_width_m > 0 AND footprint_depth_m > 0", name="ck_building_footprint_positive"),
        CheckConstraint("category IN ('residential', 'commercial', 'industrial', 'hospital', 'educational')", name="ck_building_category"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    city_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("cities.id", ondelete="CASCADE"), index=True)
    code: Mapped[str] = mapped_column(String(30), nullable=False)
    name: Mapped[str] = mapped_column(String(140), nullable=False)
    category: Mapped[str] = mapped_column(String(30), nullable=False)
    x: Mapped[float] = mapped_column(Float, nullable=False)
    y: Mapped[float] = mapped_column(Float, nullable=False)
    floors: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    footprint_width_m: Mapped[float] = mapped_column(Float, default=42, nullable=False)
    footprint_depth_m: Mapped[float] = mapped_column(Float, default=34, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    city: Mapped["City"] = relationship(back_populates="buildings")
