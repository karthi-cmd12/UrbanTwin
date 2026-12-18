"""Add city-scoped geographic features and source provenance.

Revision ID: 0003_geospatial_foundation
Revises: 0002_city_model
"""

import sqlalchemy as sa
from geoalchemy2 import Geometry
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0003_geospatial_foundation"
down_revision = "0002_city_model"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The PostGIS package is installed by the PostgreSQL 17 Compose image. Keep this
    # extension on downgrade because other database objects may use it later.
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis")

    op.add_column("cities", sa.Column("geographic_center_latitude", sa.Float(), nullable=True))
    op.add_column("cities", sa.Column("geographic_center_longitude", sa.Float(), nullable=True))
    op.add_column("cities", sa.Column("geographic_crs_srid", sa.Integer(), nullable=True))
    op.create_check_constraint(
        "ck_cities_geographic_center",
        "cities",
        "(geographic_center_latitude IS NULL AND geographic_center_longitude IS NULL) OR "
        "(geographic_center_latitude IS NOT NULL AND geographic_center_longitude IS NOT NULL AND "
        "geographic_center_latitude BETWEEN -90 AND 90 AND "
        "geographic_center_longitude BETWEEN -180 AND 180)",
    )
    op.create_check_constraint(
        "ck_cities_geographic_crs_srid_positive", "cities", "geographic_crs_srid IS NULL OR geographic_crs_srid > 0"
    )

    uuid = postgresql.UUID(as_uuid=True)
    jsonb = postgresql.JSONB()
    op.create_table(
        "geospatial_import_jobs",
        sa.Column("id", uuid, primary_key=True, nullable=False),
        sa.Column("city_id", uuid, sa.ForeignKey("cities.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("source_dataset", sa.String(120), nullable=False),
        sa.Column("source_url", sa.Text(), nullable=True),
        sa.Column("source_version", sa.String(160), nullable=True),
        sa.Column("snapshot_timestamp", sa.DateTime(timezone=True), nullable=True),
        sa.Column("source_crs_srid", sa.Integer(), nullable=True),
        sa.Column("target_crs_srid", sa.Integer(), nullable=True),
        sa.Column("license_name", sa.String(160), nullable=False),
        sa.Column("attribution", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), server_default="pending", nullable=False),
        sa.Column("validation_status", sa.String(16), server_default="pending", nullable=False),
        sa.Column("validation_errors", jsonb, server_default=sa.text("'[]'::jsonb"), nullable=False),
        sa.Column("records_read", sa.Integer(), server_default="0", nullable=False),
        sa.Column("records_imported", sa.Integer(), server_default="0", nullable=False),
        sa.Column("records_rejected", sa.Integer(), server_default="0", nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("city_id", "id", name="uq_geo_import_jobs_city_id"),
        sa.UniqueConstraint("city_id", "id", "source_dataset", name="uq_geo_import_jobs_city_source"),
        sa.CheckConstraint(
            "status IN ('pending', 'running', 'succeeded', 'partial', 'failed')",
            name="ck_geo_import_jobs_status",
        ),
        sa.CheckConstraint(
            "validation_status IN ('pending', 'valid', 'invalid', 'partial')",
            name="ck_geo_import_jobs_validation_status",
        ),
        sa.CheckConstraint("source_crs_srid IS NULL OR source_crs_srid > 0", name="ck_geo_import_source_srid"),
        sa.CheckConstraint("target_crs_srid IS NULL OR target_crs_srid > 0", name="ck_geo_import_target_srid"),
        sa.CheckConstraint(
            "records_read >= 0 AND records_imported >= 0 AND records_rejected >= 0",
            name="ck_geo_import_job_counts_nonnegative",
        ),
        sa.CheckConstraint(
            "finished_at IS NULL OR started_at IS NULL OR finished_at >= started_at",
            name="ck_geo_import_job_times",
        ),
    )
    op.create_index("ix_geo_import_jobs_city_status", "geospatial_import_jobs", ["city_id", "status"])

    op.create_table(
        "geographic_features",
        sa.Column("id", uuid, primary_key=True, nullable=False),
        sa.Column("city_id", uuid, sa.ForeignKey("cities.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("import_job_id", uuid, nullable=False),
        sa.Column("feature_type", sa.String(24), nullable=False),
        sa.Column("source_dataset", sa.String(120), nullable=False),
        sa.Column("osm_element_type", sa.String(10), nullable=True),
        sa.Column("osm_element_id", sa.BigInteger(), nullable=True),
        sa.Column("source_version", sa.String(160), nullable=True),
        sa.Column("source_updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("imported_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("original_tags", jsonb, server_default=sa.text("'{}'::jsonb"), nullable=False),
        sa.Column("source_attributes", jsonb, server_default=sa.text("'{}'::jsonb"), nullable=False),
        sa.Column(
            "geometry",
            Geometry(geometry_type="GEOMETRY", srid=4326, dimension=2, spatial_index=False),
            nullable=False,
        ),
        sa.Column("source_height_m", sa.Float(), nullable=True),
        sa.Column("source_height_raw", sa.String(120), nullable=True),
        sa.Column("estimated_height_m", sa.Float(), nullable=True),
        sa.Column("height_estimation_method", sa.Text(), nullable=True),
        sa.Column("height_uncertainty_m", sa.Float(), nullable=True),
        sa.Column("height_confidence", sa.Float(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(
            ["city_id", "import_job_id", "source_dataset"],
            ["geospatial_import_jobs.city_id", "geospatial_import_jobs.id", "geospatial_import_jobs.source_dataset"],
            name="fk_geo_features_city_import_source",
            ondelete="RESTRICT",
        ),
        sa.UniqueConstraint(
            "city_id", "source_dataset", "osm_element_type", "osm_element_id",
            name="uq_geo_features_city_osm_element",
        ),
        sa.CheckConstraint(
            "feature_type IN ('building', 'road', 'green_space', 'waterway', 'boundary', 'public_facility', 'other')",
            name="ck_geo_features_feature_type",
        ),
        sa.CheckConstraint(
            "(osm_element_type IS NULL AND osm_element_id IS NULL) OR "
            "(osm_element_type IN ('node', 'way', 'relation') AND osm_element_id > 0)",
            name="ck_geo_features_osm_identity",
        ),
        sa.CheckConstraint("source_height_m IS NULL OR source_height_m > 0", name="ck_geo_features_source_height_positive"),
        sa.CheckConstraint("estimated_height_m IS NULL OR estimated_height_m > 0", name="ck_geo_features_estimated_height_positive"),
        sa.CheckConstraint(
            "estimated_height_m IS NULL OR height_estimation_method IS NOT NULL",
            name="ck_geo_features_estimate_method_required",
        ),
        sa.CheckConstraint("height_uncertainty_m IS NULL OR height_uncertainty_m >= 0", name="ck_geo_features_height_uncertainty_nonnegative"),
        sa.CheckConstraint(
            "height_confidence IS NULL OR (height_confidence >= 0 AND height_confidence <= 1)",
            name="ck_geo_features_height_confidence_range",
        ),
        sa.CheckConstraint("ST_IsValid(geometry)", name="ck_geo_features_geometry_valid"),
        sa.CheckConstraint("NOT ST_IsEmpty(geometry)", name="ck_geo_features_geometry_not_empty"),
        sa.CheckConstraint(
            "ST_XMin(geometry) >= -180 AND ST_XMax(geometry) <= 180 AND "
            "ST_YMin(geometry) >= -90 AND ST_YMax(geometry) <= 90",
            name="ck_geo_features_wgs84_coordinate_bounds",
        ),
        sa.CheckConstraint(
            "(feature_type IN ('building', 'green_space', 'boundary') AND "
            "GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON')) OR "
            "(feature_type IN ('road', 'waterway') AND "
            "GeometryType(geometry) IN ('LINESTRING', 'MULTILINESTRING')) OR "
            "(feature_type IN ('public_facility', 'other'))",
            name="ck_geo_features_geometry_matches_type",
        ),
    )
    op.create_index(
        "ix_geographic_features_geometry", "geographic_features", ["geometry"], postgresql_using="gist"
    )
    op.create_index("ix_geographic_features_city_type", "geographic_features", ["city_id", "feature_type"])


def downgrade() -> None:
    bind = op.get_bind()
    has_geospatial_data = bind.execute(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM geographic_features) "
            "OR EXISTS (SELECT 1 FROM geospatial_import_jobs) "
            "OR EXISTS (SELECT 1 FROM cities WHERE geographic_center_latitude IS NOT NULL "
            "OR geographic_center_longitude IS NOT NULL OR geographic_crs_srid IS NOT NULL)"
        )
    ).scalar_one()
    if has_geospatial_data:
        raise RuntimeError(
            "Refusing to remove geospatial data. Export or explicitly archive city metadata, "
            "features, and import jobs before downgrading."
        )

    op.drop_index("ix_geographic_features_city_type", table_name="geographic_features")
    op.drop_index("ix_geographic_features_geometry", table_name="geographic_features")
    op.drop_table("geographic_features")
    op.drop_index("ix_geo_import_jobs_city_status", table_name="geospatial_import_jobs")
    op.drop_table("geospatial_import_jobs")
    op.drop_constraint("ck_cities_geographic_crs_srid_positive", "cities", type_="check")
    op.drop_constraint("ck_cities_geographic_center", "cities", type_="check")
    op.drop_column("cities", "geographic_crs_srid")
    op.drop_column("cities", "geographic_center_longitude")
    op.drop_column("cities", "geographic_center_latitude")
