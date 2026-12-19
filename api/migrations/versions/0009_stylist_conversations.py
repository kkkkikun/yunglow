"""新增智能搭配多轮会话、消息记录与穿搭方案持久化表。

Revision ID: 0009_stylist_conversations
Revises: 0008_favorites_preferences
"""

import sqlalchemy as sa
from alembic import op

revision = "0009_stylist_conversations"
down_revision = "0008_favorites_preferences"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "stylist_conversations",
        sa.Column("conversation_id", sa.String(64), primary_key=True),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column("title", sa.String(128), nullable=False, server_default=""),
        sa.Column("state_json", sa.JSON(), nullable=False),
        sa.Column("turn_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_stylist_conversations_user_id", "stylist_conversations", ["user_id"])
    op.create_index("ix_stylist_conversations_expires_at", "stylist_conversations", ["expires_at"])

    op.create_table(
        "stylist_messages",
        sa.Column("message_id", sa.String(64), primary_key=True),
        sa.Column(
            "conversation_id",
            sa.String(64),
            sa.ForeignKey("stylist_conversations.conversation_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column("turn_index", sa.Integer(), nullable=False),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("content", sa.String(2000), nullable=False),
        sa.Column("request_key", sa.String(128), nullable=True),
        sa.Column("parsed_intent_json", sa.JSON(), nullable=True),
        sa.Column("source", sa.String(16), nullable=True),
        sa.Column("fallback", sa.String(32), nullable=True),
        sa.Column("latency_ms", sa.Integer(), nullable=True),
        sa.Column("usage_json", sa.JSON(), nullable=True),
        sa.Column("response_json", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_stylist_messages_conversation_id", "stylist_messages", ["conversation_id"])
    op.create_index("ix_stylist_messages_user_id", "stylist_messages", ["user_id"])
    op.create_index("ix_stylist_messages_request_key", "stylist_messages", ["request_key"])

    op.create_table(
        "stylist_outfits",
        sa.Column("outfit_id", sa.String(64), primary_key=True),
        sa.Column(
            "conversation_id",
            sa.String(64),
            sa.ForeignKey("stylist_conversations.conversation_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "message_id",
            sa.String(64),
            sa.ForeignKey("stylist_messages.message_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column("turn_index", sa.Integer(), nullable=False),
        sa.Column("rank_index", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(128), nullable=False),
        sa.Column("summary", sa.String(256), nullable=False),
        sa.Column("top_sample_id", sa.String(64), nullable=False),
        sa.Column("bottom_sample_id", sa.String(64), nullable=True),
        sa.Column("data_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_stylist_outfits_conversation_id", "stylist_outfits", ["conversation_id"])
    op.create_index("ix_stylist_outfits_message_id", "stylist_outfits", ["message_id"])
    op.create_index("ix_stylist_outfits_user_id", "stylist_outfits", ["user_id"])
    op.create_index(
        "ix_stylist_outfits_conv_turn",
        "stylist_outfits",
        ["conversation_id", "turn_index"],
    )


def downgrade() -> None:
    op.drop_index("ix_stylist_outfits_conv_turn", table_name="stylist_outfits")
    op.drop_index("ix_stylist_outfits_user_id", table_name="stylist_outfits")
    op.drop_index("ix_stylist_outfits_message_id", table_name="stylist_outfits")
    op.drop_index("ix_stylist_outfits_conversation_id", table_name="stylist_outfits")
    op.drop_table("stylist_outfits")

    op.drop_index("ix_stylist_messages_request_key", table_name="stylist_messages")
    op.drop_index("ix_stylist_messages_user_id", table_name="stylist_messages")
    op.drop_index("ix_stylist_messages_conversation_id", table_name="stylist_messages")
    op.drop_table("stylist_messages")

    op.drop_index("ix_stylist_conversations_expires_at", table_name="stylist_conversations")
    op.drop_index("ix_stylist_conversations_user_id", table_name="stylist_conversations")
    op.drop_table("stylist_conversations")
