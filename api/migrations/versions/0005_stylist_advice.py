"""增加用户智能搭配建议记录。

Revision ID: 0005_stylist_advice
Revises: 0004_demo_orders
"""

import sqlalchemy as sa
from alembic import op

revision = "0005_stylist_advice"
down_revision = "0004_demo_orders"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "advice",
        sa.Column("advice_id", sa.String(length=64), primary_key=True),
        sa.Column("user_id", sa.String(length=64), nullable=False),
        sa.Column("sku_id", sa.String(length=64), nullable=False),
        sa.Column("craft_id", sa.String(length=64), nullable=True),
        sa.Column("scene_id", sa.String(length=64), nullable=True),
        sa.Column("hair", sa.String(length=256), nullable=False),
        sa.Column("makeup", sa.String(length=256), nullable=False),
        sa.Column("accessories", sa.String(length=256), nullable=False),
        sa.Column("reason", sa.String(length=512), nullable=False),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("fallback", sa.String(length=16), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_advice_user_id", "advice", ["user_id"])
    op.create_index("ix_advice_sku_id", "advice", ["sku_id"])


def downgrade() -> None:
    op.drop_index("ix_advice_sku_id", table_name="advice")
    op.drop_index("ix_advice_user_id", table_name="advice")
    op.drop_table("advice")
