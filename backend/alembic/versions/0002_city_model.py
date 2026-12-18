"""Add fictional city model and infrastructure entities.

Revision ID: 0002_city_model
Revises: 0001_initial
"""
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0002_city_model"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    uuid = postgresql.UUID(as_uuid=True)
    op.create_table(
        "cities",
        sa.Column("id", uuid, primary_key=True, nullable=False),
        sa.Column("slug", sa.String(80), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("description", sa.String(500), nullable=False),
        sa.Column("coordinate_system", sa.String(80), nullable=False),
        sa.Column("center_x", sa.Float(), nullable=False),
        sa.Column("center_y", sa.Float(), nullable=False),
        sa.Column("is_simulated", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("slug", name="uq_cities_slug"),
    )

    op.create_table(
        "intersections",
        sa.Column("id", uuid, primary_key=True, nullable=False),
        sa.Column("city_id", uuid, sa.ForeignKey("cities.id", ondelete="CASCADE"), nullable=False),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("x", sa.Float(), nullable=False),
        sa.Column("y", sa.Float(), nullable=False),
        sa.Column("has_traffic_signal", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("city_id", "code", name="uq_intersection_city_code"),
    )
    op.create_index("ix_intersections_city_id", "intersections", ["city_id"])

    op.create_table(
        "road_segments",
        sa.Column("id", uuid, primary_key=True, nullable=False),
        sa.Column("city_id", uuid, sa.ForeignKey("cities.id", ondelete="CASCADE"), nullable=False),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("start_intersection_id", uuid, sa.ForeignKey("intersections.id", ondelete="CASCADE"), nullable=False),
        sa.Column("end_intersection_id", uuid, sa.ForeignKey("intersections.id", ondelete="CASCADE"), nullable=False),
        sa.Column("length_m", sa.Float(), nullable=False),
        sa.Column("speed_limit_kph", sa.Integer(), nullable=False),
        sa.Column("lanes", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("city_id", "code", name="uq_road_city_code"),
        sa.CheckConstraint("length_m > 0", name="ck_road_length_positive"),
        sa.CheckConstraint("speed_limit_kph > 0", name="ck_road_speed_positive"),
        sa.CheckConstraint("lanes > 0", name="ck_road_lanes_positive"),
    )
    for column in ("city_id", "start_intersection_id", "end_intersection_id"):
        op.create_index(f"ix_road_segments_{column}", "road_segments", [column])

    op.create_table(
        "buildings",
        sa.Column("id", uuid, primary_key=True, nullable=False),
        sa.Column("city_id", uuid, sa.ForeignKey("cities.id", ondelete="CASCADE"), nullable=False),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("name", sa.String(140), nullable=False),
        sa.Column("category", sa.String(30), nullable=False),
        sa.Column("x", sa.Float(), nullable=False),
        sa.Column("y", sa.Float(), nullable=False),
        sa.Column("floors", sa.Integer(), nullable=False),
        sa.Column("footprint_width_m", sa.Float(), nullable=False),
        sa.Column("footprint_depth_m", sa.Float(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("city_id", "code", name="uq_building_city_code"),
        sa.CheckConstraint("floors > 0", name="ck_building_floors_positive"),
        sa.CheckConstraint("footprint_width_m > 0 AND footprint_depth_m > 0", name="ck_building_footprint_positive"),
        sa.CheckConstraint("category IN ('residential', 'commercial', 'industrial', 'hospital', 'educational')", name="ck_building_category"),
    )
    op.create_index("ix_buildings_city_id", "buildings", ["city_id"])

    op.create_table(
        "utility_assets",
        sa.Column("id", uuid, primary_key=True, nullable=False),
        sa.Column("city_id", uuid, sa.ForeignKey("cities.id", ondelete="CASCADE"), nullable=False),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("name", sa.String(140), nullable=False),
        sa.Column("asset_type", sa.String(40), nullable=False),
        sa.Column("x", sa.Float(), nullable=False),
        sa.Column("y", sa.Float(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("city_id", "code", name="uq_utility_city_code"),
        sa.CheckConstraint("asset_type IN ('substation', 'transformer', 'water_treatment', 'reservoir', 'pump_station')", name="ck_utility_type"),
    )
    op.create_index("ix_utility_assets_city_id", "utility_assets", ["city_id"])

    op.create_table(
        "sensors",
        sa.Column("id", uuid, primary_key=True, nullable=False),
        sa.Column("city_id", uuid, sa.ForeignKey("cities.id", ondelete="CASCADE"), nullable=False),
        sa.Column("asset_id", uuid, sa.ForeignKey("utility_assets.id", ondelete="SET NULL"), nullable=True),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("name", sa.String(140), nullable=False),
        sa.Column("sensor_type", sa.String(40), nullable=False),
        sa.Column("x", sa.Float(), nullable=False),
        sa.Column("y", sa.Float(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("city_id", "code", name="uq_sensor_city_code"),
    )
    op.create_index("ix_sensors_city_id", "sensors", ["city_id"])


def downgrade() -> None:
    op.drop_index("ix_sensors_city_id", table_name="sensors")
    op.drop_table("sensors")
    op.drop_index("ix_utility_assets_city_id", table_name="utility_assets")
    op.drop_table("utility_assets")
    op.drop_index("ix_buildings_city_id", table_name="buildings")
    op.drop_table("buildings")
    for column in ("end_intersection_id", "start_intersection_id", "city_id"):
        op.drop_index(f"ix_road_segments_{column}", table_name="road_segments")
    op.drop_table("road_segments")
    op.drop_index("ix_intersections_city_id", table_name="intersections")
    op.drop_table("intersections")
    op.drop_table("cities")
