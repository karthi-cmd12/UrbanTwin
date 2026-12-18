import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models import City, RoadSegment


class Intersection(Base):
    __tablename__ = "intersections"
    __table_args__ = (UniqueConstraint("city_id", "code", name="uq_intersection_city_code"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    city_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("cities.id", ondelete="CASCADE"), index=True)
    code: Mapped[str] = mapped_column(String(30), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    x: Mapped[float] = mapped_column(Float, nullable=False)
    y: Mapped[float] = mapped_column(Float, nullable=False)
    has_traffic_signal: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    city: Mapped["City"] = relationship(back_populates="intersections")
    outgoing_roads: Mapped[list["RoadSegment"]] = relationship(back_populates="start_intersection", foreign_keys="RoadSegment.start_intersection_id")
    incoming_roads: Mapped[list["RoadSegment"]] = relationship(back_populates="end_intersection", foreign_keys="RoadSegment.end_intersection_id")
