"""Keep un-clipped OSM geometry and support polygon water bodies.

Revision ID: 0004_geographic_source_geometry
Revises: 0003_geospatial_foundation
"""

import sqlalchemy as sa
from geoalchemy2 import Geometry

from alembic import op

revision = "0004_geographic_source_geometry"
down_revision = "0003_geospatial_foundation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "geographic_features",
        sa.Column("source_geometry", Geometry(geometry_type="GEOMETRY", srid=4326, dimension=2), nullable=True),
    )
    # Existing rows predate clipping; preserve their exact stored geometry as source geometry.
    op.execute("UPDATE geographic_features SET source_geometry = geometry")
    op.drop_constraint("ck_geo_features_feature_type", "geographic_features", type_="check")
    op.create_check_constraint(
        "ck_geo_features_feature_type",
        "geographic_features",
        "feature_type IN ('building', 'road', 'green_space', 'waterway', 'water_body', 'boundary', 'public_facility', 'other')",
    )
    op.drop_constraint("ck_geo_features_geometry_matches_type", "geographic_features", type_="check")
    op.create_check_constraint(
        "ck_geo_features_geometry_matches_type",
        "geographic_features",
        "(feature_type IN ('building', 'green_space', 'water_body', 'boundary') AND "
        "GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON')) OR "
        "(feature_type IN ('road', 'waterway') AND "
        "GeometryType(geometry) IN ('LINESTRING', 'MULTILINESTRING')) OR "
        "(feature_type IN ('public_facility', 'other'))",
    )


def downgrade() -> None:
    bind = op.get_bind()
    has_water_bodies = bind.execute(
        sa.text("SELECT EXISTS (SELECT 1 FROM geographic_features WHERE feature_type = 'water_body')")
    ).scalar_one()
    if has_water_bodies:
        raise RuntimeError("Refusing to downgrade while water-body records exist; archive them first.")
    op.drop_constraint("ck_geo_features_geometry_matches_type", "geographic_features", type_="check")
    op.create_check_constraint(
        "ck_geo_features_geometry_matches_type",
        "geographic_features",
        "(feature_type IN ('building', 'green_space', 'boundary') AND "
        "GeometryType(geometry) IN ('POLYGON', 'MULTIPOLYGON')) OR "
        "(feature_type IN ('road', 'waterway') AND "
        "GeometryType(geometry) IN ('LINESTRING', 'MULTILINESTRING')) OR "
        "(feature_type IN ('public_facility', 'other'))",
    )
    op.drop_constraint("ck_geo_features_feature_type", "geographic_features", type_="check")
    op.create_check_constraint(
        "ck_geo_features_feature_type",
        "geographic_features",
        "feature_type IN ('building', 'road', 'green_space', 'waterway', 'boundary', 'public_facility', 'other')",
    )
    op.drop_column("geographic_features", "source_geometry")
