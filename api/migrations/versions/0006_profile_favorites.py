"""添加匿名用户偏好和收藏。

Revision ID: 0006_profile_favorites
Revises: 0005_stylist_advice
"""

import sqlalchemy as sa
from alembic import op

revision = "0006_profile_favorites"
down_revision = "0005_stylist_advice"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_profiles",
        sa.Column("user_id", sa.String(length=64), primary_key=True),
        sa.Column("colors", sa.JSON(), nullable=False),
        sa.Column("styles", sa.JSON(), nullable=False),
        sa.Column("occasions", sa.JSON(), nullable=False),
        sa.Column("budget_max_fen", sa.Integer(), nullable=True),
        sa.Column("feed_reset_revision", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_table(
        "favorites",
        sa.Column("user_id", sa.String(length=64), primary_key=True),
        sa.Column("kind", sa.String(length=16), primary_key=True),
        sa.Column("target_id", sa.String(length=64), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_table("favorites")
    op.drop_table("user_profiles")
