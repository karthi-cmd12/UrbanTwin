"""Add explicit per-city capability overrides.

Revision ID: 0007_city_capability_config
Revises: 0006_city_administrative_region
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0007_city_capability_config"
down_revision = "0006_city_administrative_region"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("cities", sa.Column("capability_config", postgresql.JSONB(), nullable=True))
    op.create_check_constraint(
        "ck_cities_capability_config_object",
        "cities",
        "capability_config IS NULL OR jsonb_typeof(capability_config) = 'object'",
    )


def downgrade() -> None:
    bind = op.get_bind()
    has_configuration = bind.execute(
        sa.text("SELECT EXISTS (SELECT 1 FROM cities WHERE capability_config IS NOT NULL)")
    ).scalar_one()
    if has_configuration:
        raise RuntimeError("Refusing to remove configured city capabilities; archive the values before downgrading.")
    op.drop_constraint("ck_cities_capability_config_object", "cities", type_="check")
    op.drop_column("cities", "capability_config")
