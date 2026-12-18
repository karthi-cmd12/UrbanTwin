"""Add optional administrative region metadata to cities."""

import sqlalchemy as sa

from alembic import op

revision = "0006_city_administrative_region"
down_revision = "0005_import_category_counts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("cities", sa.Column("administrative_region", sa.String(length=160), nullable=True))


def downgrade() -> None:
    op.drop_column("cities", "administrative_region")
