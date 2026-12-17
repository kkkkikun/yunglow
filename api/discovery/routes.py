import base64
import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select

from catalog.routes import load_products, require_user
from core.models import FeedEvent

SCENE_PATH = Path(__file__).parents[1] / "../contracts/examples/scenes.json"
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
    with SCENE_PATH.resolve().open(encoding="utf-8") as source:
        return json.load(source)["items"]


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
        events = list(db.scalars(select(FeedEvent).where(FeedEvent.user_id == user_id)).all())

    all_scenes = load_scenes()
    liked_ids = [event.scene_id for event in events if event.event_type == "like"]
    seen_ids = {event.scene_id for event in events}
    liked_scenes = [scene for scene in all_scenes if scene["scene_id"] in liked_ids]
    liked_tags = (
        set().union(*(set(scene["tags"]) for scene in liked_scenes)) if liked_scenes else set()
    )
    candidates = [scene for scene in all_scenes if scene["scene_id"] not in seen_ids]
    products = {sku["sku_id"]: sku for product in load_products() for sku in product["skus"]}

    def score(scene: dict[str, Any]) -> tuple[int, str]:
        overlap = sum(len(set(scene["tags"]) & set(liked["tags"])) for liked in liked_scenes)
        return -3 * overlap, scene["scene_id"]

    result = []
    for scene in sorted(candidates, key=score):
        matching_tags = sorted(set(scene["tags"]) & liked_tags)
        reason = (
            f"与你喜欢的「{'、'.join(matching_tags)}」灵感相关"
            if matching_tags
            else "测试灵感，按场景编号稳定排序"
        )
        hotspots = []
        for hotspot in scene["hotspots"]:
            sku = products.get(hotspot["sku_id"])
            if sku is not None:
                fields = (
                    "sku_id",
                    "product_id",
                    "color_name",
                    "base_fen",
                    "photo_url",
                    "image_kind",
                )
                hotspots.append({**hotspot, "sku": {key: sku[key] for key in fields}})
        result.append({**scene, "hotspots": hotspots, "reason": reason})
    revision = max((event.revision for event in events), default=0)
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
        revision = (
            db.scalar(select(func.max(FeedEvent.revision)).where(FeedEvent.user_id == user_id)) or 0
        ) + 1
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
