import base64
import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select

from catalog.routes import require_user
from catalog.service import load_catalog
from core.models import FeedEvent, UserProfile

router = APIRouter(tags=["discovery"], dependencies=[Depends(require_user)])


class EventInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event_id: str = Field(min_length=1, max_length=64)
    type: str
    scene_id: str = Field(min_length=1, max_length=64)

    @field_validator("type")
    @classmethod
    def validate_type(cls, value: str) -> str:
        if value not in {"like", "skip"}:
            raise ValueError("仅支持 like 和 skip")
        return value


def load_scenes() -> list[dict[str, Any]]:
    return list(load_catalog().scenes.values())


def encode_cursor(revision: int, offset: int) -> str:
    raw = json.dumps({"revision": revision, "offset": offset}, separators=(",", ":"))
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def decode_cursor(cursor: str) -> tuple[int, int]:
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
        value = json.loads(raw)
        revision, offset = value["revision"], value["offset"]
        if type(revision) is not int or type(offset) is not int or revision < 0 or offset < 0:
            raise ValueError
        return revision, offset
    except (ValueError, TypeError, KeyError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="BAD_CURSOR") from exc


def build_feed(request: Request, user_id: str) -> tuple[list[dict[str, Any]], int]:
    with request.app.state.session_factory() as db:
        all_events = list(db.scalars(select(FeedEvent).where(FeedEvent.user_id == user_id)).all())
        profile = db.get(UserProfile, user_id)
        reset_revision = profile.feed_reset_revision if profile is not None else 0
        events = [event for event in all_events if event.revision > reset_revision]

    all_scenes = load_scenes()
    liked_ids = [event.scene_id for event in events if event.event_type == "like"]
    seen_ids = {event.scene_id for event in events}
    liked_scenes = [scene for scene in all_scenes if scene["scene_id"] in liked_ids]
    liked_tags = (
        set().union(*(set(scene["tags"]) for scene in liked_scenes)) if liked_scenes else set()
    )
    candidates = [scene for scene in all_scenes if scene["scene_id"] not in seen_ids]

    def score(scene: dict[str, Any]) -> tuple[int, str]:
        overlap = sum(len(set(scene["tags"]) & set(liked["tags"])) for liked in liked_scenes)
        return -3 * overlap, scene["scene_id"]

    result = []
    for scene in sorted(candidates, key=score):
        matching_tags = sorted(set(scene["tags"]) & liked_tags)
        reason = (
            f"与你喜欢的「{'、'.join(matching_tags)}」灵感相关"
            if matching_tags
            else ("测试灵感，按场景编号稳定排序" if scene["is_test_data"] else "按场景编号稳定排序")
        )
        result.append({**scene, "reason": reason})
    revision = max(reset_revision, max((event.revision for event in all_events), default=0))
    return result, revision


@router.get("/feed")
def get_feed(
    request: Request,
    user_id: str = Depends(require_user),
    cursor: str | None = None,
    limit: int = Query(default=20, ge=1, le=50),
) -> dict[str, Any]:
    items, revision = build_feed(request, user_id)
    offset = 0
    if cursor is not None:
        cursor_revision, offset = decode_cursor(cursor)
        if cursor_revision != revision:
            raise HTTPException(status_code=400, detail="BAD_CURSOR")
    page = items[offset : offset + limit]
    next_offset = offset + len(page)
    next_cursor = encode_cursor(revision, next_offset) if next_offset < len(items) else None
    return {"items": page, "next_cursor": next_cursor}


@router.post("/events", status_code=201)
def create_event(
    body: EventInput,
    request: Request,
    response: Response,
    user_id: str = Depends(require_user),
) -> dict[str, Any]:
    scenes = {scene["scene_id"] for scene in load_scenes()}
    if body.scene_id not in scenes:
        raise HTTPException(status_code=422, detail="INVALID_INPUT")
    with request.app.state.session_factory() as db:
        existing = db.get(FeedEvent, (user_id, body.event_id))
        if existing is not None:
            if existing.event_type != body.type or existing.scene_id != body.scene_id:
                raise HTTPException(status_code=409, detail="IDEMPOTENCY_CONFLICT")
            response.status_code = 200
            return {"event_id": existing.event_id, "revision": existing.revision}
        latest_event_revision = (
            db.scalar(select(func.max(FeedEvent.revision)).where(FeedEvent.user_id == user_id)) or 0
        )
        profile = db.get(UserProfile, user_id)
        reset_revision = profile.feed_reset_revision if profile is not None else 0
        revision = max(latest_event_revision, reset_revision) + 1
        db.add(
            FeedEvent(
                user_id=user_id,
                event_id=body.event_id,
                event_type=body.type,
                scene_id=body.scene_id,
                revision=revision,
            )
        )
        db.commit()
    return {"event_id": body.event_id, "revision": revision}
