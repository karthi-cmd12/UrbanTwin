"""Track imported counts by feature category."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0005_import_category_counts"
down_revision = "0004_geographic_source_geometry"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "geospatial_import_jobs",
        sa.Column("category_counts", postgresql.JSONB(), server_default=sa.text("'{}'::jsonb"), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("geospatial_import_jobs", "category_counts")
