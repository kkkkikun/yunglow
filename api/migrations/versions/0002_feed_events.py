"""增加匿名用户发现事件。"""

import sqlalchemy as sa
from alembic import op

revision = "0002_feed_events"
down_revision = "0001_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "feed_events",
        sa.Column("user_id", sa.String(length=64), primary_key=True),
        sa.Column("event_id", sa.String(length=64), primary_key=True),
        sa.Column("event_type", sa.String(length=16), nullable=False),
        sa.Column("scene_id", sa.String(length=64), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_feed_events_scene_id", "feed_events", ["scene_id"])


def downgrade() -> None:
    op.drop_index("ix_feed_events_scene_id", table_name="feed_events")
    op.drop_table("feed_events")
