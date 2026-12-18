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
    from app.models import City, Intersection


class RoadSegment(Base):
    __tablename__ = "road_segments"
    __table_args__ = (
        UniqueConstraint("city_id", "code", name="uq_road_city_code"),
        CheckConstraint("length_m > 0", name="ck_road_length_positive"),
        CheckConstraint("speed_limit_kph > 0", name="ck_road_speed_positive"),
        CheckConstraint("lanes > 0", name="ck_road_lanes_positive"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    city_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("cities.id", ondelete="CASCADE"), index=True)
    code: Mapped[str] = mapped_column(String(30), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    start_intersection_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("intersections.id", ondelete="CASCADE"), index=True)
    end_intersection_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("intersections.id", ondelete="CASCADE"), index=True)
    length_m: Mapped[float] = mapped_column(Float, nullable=False)
    speed_limit_kph: Mapped[int] = mapped_column(Integer, nullable=False)
    lanes: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    city: Mapped["City"] = relationship(back_populates="roads")
    start_intersection: Mapped["Intersection"] = relationship(back_populates="outgoing_roads", foreign_keys=[start_intersection_id], lazy="joined")
    end_intersection: Mapped["Intersection"] = relationship(back_populates="incoming_roads", foreign_keys=[end_intersection_id], lazy="joined")
