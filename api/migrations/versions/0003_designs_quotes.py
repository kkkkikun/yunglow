"""增加用户定制方案与报价表。

Revision ID: 0003_designs_quotes
Revises: 0002_feed_events
"""

import sqlalchemy as sa
from alembic import op

revision = "0003_designs_quotes"
down_revision = "0002_feed_events"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "designs",
        sa.Column("design_id", sa.String(length=64), primary_key=True),
        sa.Column("user_id", sa.String(length=64), nullable=False),
        sa.Column("sku_id", sa.String(length=64), nullable=False),
        sa.Column("craft_id", sa.String(length=64), nullable=True),
        sa.Column("scene_id", sa.String(length=64), nullable=True),
        sa.Column("product_version", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_designs_user_id", "designs", ["user_id"])
    op.create_index("ix_designs_sku_id", "designs", ["sku_id"])
    op.create_table(
        "quotes",
        sa.Column("quote_id", sa.String(length=64), primary_key=True),
        sa.Column(
            "design_id", sa.String(length=64), sa.ForeignKey("designs.design_id"), nullable=False
        ),
        sa.Column("user_id", sa.String(length=64), nullable=False),
        sa.Column("product_version", sa.Integer(), nullable=False),
        sa.Column("base_fen", sa.Integer(), nullable=False),
        sa.Column("extra_fen", sa.Integer(), nullable=False),
        sa.Column("total_fen", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_quotes_design_id", "quotes", ["design_id"])
    op.create_index("ix_quotes_user_id", "quotes", ["user_id"])
    op.create_index("ix_quotes_expires_at", "quotes", ["expires_at"])


def downgrade() -> None:
    op.drop_index("ix_quotes_expires_at", table_name="quotes")
    op.drop_index("ix_quotes_user_id", table_name="quotes")
    op.drop_index("ix_quotes_design_id", table_name="quotes")
    op.drop_table("quotes")
    op.drop_index("ix_designs_sku_id", table_name="designs")
    op.drop_index("ix_designs_user_id", table_name="designs")
    op.drop_table("designs")
