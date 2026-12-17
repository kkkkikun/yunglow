"""增加演示订单快照和请求键。

Revision ID: 0004_demo_orders
Revises: 0003_designs_quotes
"""

import sqlalchemy as sa
from alembic import op

revision = "0004_demo_orders"
down_revision = "0003_designs_quotes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "demo_orders",
        sa.Column("sequence", sa.Integer(), primary_key=True),
        sa.Column("order_no", sa.String(64), nullable=False, unique=True),
        sa.Column(
            "quote_id", sa.String(64), sa.ForeignKey("quotes.quote_id"), nullable=False, unique=True
        ),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column("snapshot", sa.JSON(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_demo_orders_user_id", "demo_orders", ["user_id"])
    op.create_table(
        "demo_order_keys",
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.Column("key", sa.String(128), primary_key=True),
        sa.Column("order_no", sa.String(64), sa.ForeignKey("demo_orders.order_no"), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("demo_order_keys")
    op.drop_index("ix_demo_orders_user_id", table_name="demo_orders")
    op.drop_table("demo_orders")
