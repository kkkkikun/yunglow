"""多轮对话记忆、状态机持久化、版本快照回滚与匿名用户隔离层。"""

from __future__ import annotations

import secrets
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from core.models import (
    StylistConversationRecord,
    StylistMessageRecord,
    StylistOutfitRecord,
    UserPreferenceRecord,
)
from stylist.schemas import (
    ActiveContextOut,
    ConversationDetailResponse,
    ConversationTurnOut,
    OutfitDetailResponse,
    OutfitRecommendationOut,
    ParsedIntent,
    RecommendResponse,
)

MAX_SNAPSHOTS = 6


def utc_now() -> datetime:
    return datetime.now(UTC)


def utc_iso(value: datetime | None) -> str:
    if value is None:
        value = utc_now()
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def default_conversation_state() -> dict[str, Any]:
    return {
        "gender": None,
        "occasion": None,
        "styles": [],
        "formality": None,
        "excluded_categories": [],
        "excluded_colors": [],
        "excluded_sample_ids": [],
        "locked_items": [],
        "selected_outfit_id": None,
        "seen_combos": [],
        "revision": 0,
        "snapshots": [],
    }


def active_context_from_state(state: dict[str, Any]) -> ActiveContextOut:
    return ActiveContextOut(
        gender=state.get("gender"),
        occasion=state.get("occasion"),
        styles=list(state.get("styles") or []),
        formality=state.get("formality"),
        excluded_categories=list(state.get("excluded_categories") or []),
        excluded_colors=list(state.get("excluded_colors") or []),
        excluded_sample_ids=list(state.get("excluded_sample_ids") or []),
        locked_items=list(state.get("locked_items") or []),
        selected_outfit_id=state.get("selected_outfit_id"),
        revision=int(state.get("revision") or 0),
    )


def load_user_preferences(db: Session, user_id: str) -> dict[str, Any]:
    row = db.get(UserPreferenceRecord, user_id)
    if row is None:
        return {"colors": [], "styles": [], "occasions": [], "budget_max_fen": None}
    return {
        "colors": list(row.colors or []),
        "styles": list(row.styles or []),
        "occasions": list(row.occasions or []),
        "budget_max_fen": row.budget_max_fen,
    }


def get_owned_conversation(
    db: Session,
    *,
    conversation_id: str,
    user_id: str,
) -> StylistConversationRecord | None:
    """严格按匿名 user_id 校验所有权与有效期，越权或已过期返回 None（外层映射 404）。"""
    row = db.scalar(
        select(StylistConversationRecord).where(
            StylistConversationRecord.conversation_id == conversation_id,
            StylistConversationRecord.user_id == user_id,
        )
    )
    if row is None:
        return None
    expires_at = row.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if expires_at <= utc_now():
        return None
    return row


def create_conversation(
    db: Session,
    *,
    user_id: str,
    title: str,
    ttl_hours: int,
) -> StylistConversationRecord:
    now = utc_now()
    record = StylistConversationRecord(
        conversation_id=f"conv_{secrets.token_urlsafe(10)}",
        user_id=user_id,
        title=title[:120],
        state_json=default_conversation_state(),
        turn_count=0,
        expires_at=now + timedelta(hours=ttl_hours),
    )
    db.add(record)
    db.flush()
    return record


def find_idempotent_response(
    db: Session,
    *,
    user_id: str,
    conversation_id: str | None,
    request_key: str | None,
) -> RecommendResponse | None:
    """按用户 + request_key 查重，防止前端抖动/重试产生重复轮次。"""
    if not request_key:
        return None
    stmt = select(StylistMessageRecord).where(
        StylistMessageRecord.user_id == user_id,
        StylistMessageRecord.role == "assistant",
        StylistMessageRecord.request_key == request_key,
    )
    if conversation_id:
        stmt = stmt.where(StylistMessageRecord.conversation_id == conversation_id)
    row = db.scalar(stmt.order_by(StylistMessageRecord.created_at.desc()))
    if row is None or not row.response_json:
        return None
    return RecommendResponse.model_validate(row.response_json)


def load_latest_turn_outfits(
    db: Session,
    *,
    conversation_id: str,
    user_id: str,
    turn_index: int | None = None,
) -> list[OutfitRecommendationOut]:
    msg_stmt = select(StylistMessageRecord).where(
        StylistMessageRecord.conversation_id == conversation_id,
        StylistMessageRecord.user_id == user_id,
        StylistMessageRecord.role == "assistant",
    )
    if turn_index is not None:
        msg_stmt = msg_stmt.where(StylistMessageRecord.turn_index == turn_index)
    else:
        msg_stmt = msg_stmt.order_by(StylistMessageRecord.turn_index.desc())
    latest_msg = db.scalar(msg_stmt.limit(1))
    if latest_msg is not None and latest_msg.response_json:
        raw_outfits = latest_msg.response_json.get("outfits") or []
        return [OutfitRecommendationOut.model_validate(item) for item in raw_outfits]

    stmt = select(StylistOutfitRecord).where(
        StylistOutfitRecord.conversation_id == conversation_id,
        StylistOutfitRecord.user_id == user_id,
    )
    if turn_index is not None:
        stmt = stmt.where(StylistOutfitRecord.turn_index == turn_index)
    rows = list(db.scalars(stmt.order_by(StylistOutfitRecord.rank_index.asc())))
    return [OutfitRecommendationOut.model_validate(r.data_json) for r in rows]


def load_outfit_by_id(
    db: Session,
    *,
    outfit_id: str,
    user_id: str,
) -> OutfitDetailResponse | None:
    row = db.scalar(
        select(StylistOutfitRecord).where(
            StylistOutfitRecord.outfit_id == outfit_id,
            StylistOutfitRecord.user_id == user_id,
        )
    )
    if row is None:
        return None
    return OutfitDetailResponse(
        conversation_id=row.conversation_id,
        message_id=row.message_id,
        turn_index=row.turn_index,
        outfit=OutfitRecommendationOut.model_validate(row.data_json),
        created_at=utc_iso(row.created_at),
    )


def load_recent_messages_summary(
    db: Session,
    *,
    conversation_id: str,
    user_id: str,
    max_turns: int = 8,
) -> list[dict[str, Any]]:
    """读取最近若干轮压缩消息上下文，严格控制传给模型的 Token 长度。"""
    rows = list(
        db.scalars(
            select(StylistMessageRecord)
            .where(
                StylistMessageRecord.conversation_id == conversation_id,
                StylistMessageRecord.user_id == user_id,
            )
            .order_by(
                StylistMessageRecord.turn_index.desc(),
                StylistMessageRecord.created_at.desc(),
            )
            .limit(max_turns * 2)
        )
    )
    rows.reverse()
    summary: list[dict[str, Any]] = []
    for row in rows:
        item: dict[str, Any] = {
            "turn": row.turn_index,
            "role": row.role,
            "content": row.content[:240],
        }
        if row.role == "assistant" and row.response_json:
            outfits = row.response_json.get("outfits") or []
            item["recommended"] = [
                {
                    "rank": o.get("rank"),
                    "outfit_id": o.get("outfit_id"),
                    "title": o.get("title"),
                    "sample_ids": (o.get("tryon") or {}).get("sample_ids", []),
                }
                for o in outfits[:4]
            ]
        summary.append(item)
    return summary


def save_turn_result(
    db: Session,
    *,
    conversation: StylistConversationRecord,
    user_id: str,
    user_message: str,
    intent: ParsedIntent,
    new_state: dict[str, Any],
    response: RecommendResponse,
    request_key: str | None,
    ttl_hours: int,
) -> None:
    """在同一事务中持久化本轮用户消息、助手响应、穿搭方案与压缩状态快照。"""
    now = utc_now()
    turn_index = response.turn_index

    user_msg = StylistMessageRecord(
        message_id=f"msg_{secrets.token_urlsafe(10)}",
        conversation_id=conversation.conversation_id,
        user_id=user_id,
        turn_index=turn_index,
        role="user",
        content=user_message[:2000],
        request_key=request_key,
        parsed_intent_json=intent.model_dump(),
    )
    assistant_msg = StylistMessageRecord(
        message_id=response.message_id,
        conversation_id=conversation.conversation_id,
        user_id=user_id,
        turn_index=turn_index,
        role="assistant",
        content=response.reply[:2000],
        request_key=request_key,
        parsed_intent_json=intent.model_dump(),
        source=response.source,
        fallback=response.fallback,
        latency_ms=response.usage.latency_ms,
        usage_json=response.usage.model_dump(),
        response_json=response.model_dump(),
    )
    db.add(user_msg)
    db.add(assistant_msg)
    db.flush()

    for outfit in response.outfits:
        # 回滚复用历史方案时 outfit_id 已存在，避免重复插入触发主键冲突
        if db.get(StylistOutfitRecord, outfit.outfit_id) is not None:
            continue
        top_id = outfit.tryon.top_id or (outfit.items[0].sample_id if outfit.items else "")
        bot_id = outfit.tryon.bottom_id
        db.add(
            StylistOutfitRecord(
                outfit_id=outfit.outfit_id,
                conversation_id=conversation.conversation_id,
                message_id=response.message_id,
                user_id=user_id,
                turn_index=turn_index,
                rank_index=outfit.rank,
                title=outfit.title[:128],
                summary=outfit.summary[:256],
                top_sample_id=top_id,
                bottom_sample_id=bot_id,
                data_json=outfit.model_dump(),
            )
        )

    # 仅保留最近 MAX_SNAPSHOTS 个状态快照，防止 state_json 无限膨胀
    snapshots = list(new_state.get("snapshots") or [])
    if len(snapshots) > MAX_SNAPSHOTS:
        new_state["snapshots"] = snapshots[-MAX_SNAPSHOTS:]
    seen_combos = list(new_state.get("seen_combos") or [])
    if len(seen_combos) > 60:
        new_state["seen_combos"] = seen_combos[-60:]

    conversation.state_json = new_state
    conversation.turn_count = turn_index
    conversation.updated_at = now
    conversation.expires_at = now + timedelta(hours=ttl_hours)
    db.commit()


def get_conversation_detail(
    db: Session,
    *,
    conversation_id: str,
    user_id: str,
) -> ConversationDetailResponse | None:
    conv = get_owned_conversation(db, conversation_id=conversation_id, user_id=user_id)
    if conv is None:
        return None
    msg_rows = list(
        db.scalars(
            select(StylistMessageRecord)
            .where(
                StylistMessageRecord.conversation_id == conversation_id,
                StylistMessageRecord.user_id == user_id,
            )
            .order_by(StylistMessageRecord.turn_index.asc(), StylistMessageRecord.created_at.asc())
        )
    )
    messages = []
    for row in msg_rows:
        outfit_ids: list[str] = []
        if row.role == "assistant" and row.response_json:
            outfit_ids = [
                o.get("outfit_id", "")
                for o in (row.response_json.get("outfits") or [])
                if o.get("outfit_id")
            ]
        messages.append(
            ConversationTurnOut(
                message_id=row.message_id,
                turn_index=row.turn_index,
                role=row.role,  # type: ignore[arg-type]
                content=row.content,
                source=row.source,
                fallback=row.fallback,
                outfit_ids=outfit_ids,
                created_at=utc_iso(row.created_at),
            )
        )

    latest_outfits = load_latest_turn_outfits(db, conversation_id=conversation_id, user_id=user_id)
    return ConversationDetailResponse(
        conversation_id=conv.conversation_id,
        title=conv.title,
        turn_count=conv.turn_count,
        active_context=active_context_from_state(conv.state_json or {}),
        messages=messages,
        latest_outfits=latest_outfits,
        created_at=utc_iso(conv.created_at),
        updated_at=utc_iso(conv.updated_at),
        expires_at=utc_iso(conv.expires_at),
    )


def delete_conversation(
    db: Session,
    *,
    conversation_id: str,
    user_id: str,
) -> bool:
    conv = db.scalar(
        select(StylistConversationRecord).where(
            StylistConversationRecord.conversation_id == conversation_id,
            StylistConversationRecord.user_id == user_id,
        )
    )
    if conv is None:
        return False
    db.execute(
        delete(StylistOutfitRecord).where(StylistOutfitRecord.conversation_id == conversation_id)
    )
    db.execute(
        delete(StylistMessageRecord).where(StylistMessageRecord.conversation_id == conversation_id)
    )
    db.delete(conv)
    db.commit()
    return True
