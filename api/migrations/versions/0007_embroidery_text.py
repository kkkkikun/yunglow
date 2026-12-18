"""保存自定义刺绣文字及其工艺选择。

Revision ID: 0007_embroidery_text
Revises: 0006_merchant_catalog
"""

import sqlalchemy as sa
from alembic import op

revision = "0007_embroidery_text"
down_revision = "0006_merchant_catalog"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("designs", sa.Column("embroidery_text", sa.String(8), nullable=True))
    op.add_column("designs", sa.Column("embroidery_position", sa.String(16), nullable=True))
    op.add_column("designs", sa.Column("embroidery_color", sa.String(16), nullable=True))


def downgrade() -> None:
    op.drop_column("designs", "embroidery_color")
    op.drop_column("designs", "embroidery_position")
    op.drop_column("designs", "embroidery_text")
