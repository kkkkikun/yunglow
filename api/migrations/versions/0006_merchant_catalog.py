"""持久化商家目录、审核与会话，并给演示订单记录所属店铺。

Revision ID: 0006_merchant_catalog
Revises: 0005_stylist_advice
"""

import sqlalchemy as sa
from alembic import op

revision = "0006_merchant_catalog"
down_revision = "0005_stylist_advice"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("demo_orders", sa.Column("merchant_id", sa.String(64), nullable=True))
    op.create_index("ix_demo_orders_merchant_id", "demo_orders", ["merchant_id"])
    op.create_table(
        "merchant_sessions",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column("merchant_id", sa.String(64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_merchant_sessions_merchant_id", "merchant_sessions", ["merchant_id"])
    op.create_index("ix_merchant_sessions_expires_at", "merchant_sessions", ["expires_at"])
    op.create_table(
        "merchant_products",
        sa.Column("product_id", sa.String(64), primary_key=True),
        sa.Column("merchant_id", sa.String(64), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
    )
    op.create_index("ix_merchant_products_merchant_id", "merchant_products", ["merchant_id"])
    op.create_table(
        "merchant_scenes",
        sa.Column("scene_id", sa.String(64), primary_key=True),
        sa.Column("merchant_id", sa.String(64), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
    )
    op.create_index("ix_merchant_scenes_merchant_id", "merchant_scenes", ["merchant_id"])


def downgrade() -> None:
    op.drop_index("ix_merchant_scenes_merchant_id", table_name="merchant_scenes")
    op.drop_table("merchant_scenes")
    op.drop_index("ix_merchant_products_merchant_id", table_name="merchant_products")
    op.drop_table("merchant_products")
    op.drop_index("ix_merchant_sessions_expires_at", table_name="merchant_sessions")
    op.drop_index("ix_merchant_sessions_merchant_id", table_name="merchant_sessions")
    op.drop_table("merchant_sessions")
    op.drop_index("ix_demo_orders_merchant_id", table_name="demo_orders")
    op.drop_column("demo_orders", "merchant_id")
