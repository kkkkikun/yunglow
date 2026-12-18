import secrets
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalog.routes import load_products, require_user
from core.config import get_settings
from core.models import AdviceRecord
from discovery.routes import load_scenes
from stylist.model import ModelCallError, get_model_advice

router = APIRouter(tags=["stylist"], dependencies=[Depends(require_user)])


class SelectionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sku_id: str = Field(min_length=1, max_length=64)
    craft_id: str | None = Field(default=None, max_length=64)
    scene_id: str | None = Field(default=None, max_length=64)


def resolve_selection(
    selection: SelectionInput,
    db: Session | None = None,
) -> tuple[dict[str, Any], dict[str, Any], dict | None]:
    product = next(
        (
            item
            for item in load_products(db)
            if any(sku["sku_id"] == selection.sku_id for sku in item["skus"])
        ),
        None,
    )
    if product is None:
        raise HTTPException(status_code=422, detail="INVALID_INPUT")
    if not product.get("authorized", False):
        raise HTTPException(status_code=409, detail="REVIEW_REQUIRED")

    sku = next((item for item in product["skus"] if item["sku_id"] == selection.sku_id), None)
    if sku is None or sku.get("stock", 0) <= 0:
        raise HTTPException(status_code=409, detail="SOLD_OUT")

    craft = None
    if selection.craft_id is not None:
        craft = next(
            (item for item in product.get("crafts", []) if item["craft_id"] == selection.craft_id),
            None,
        )
        if (
            craft is None
            or not craft.get("enabled", False)
            or selection.craft_id not in sku.get("allowed_craft_ids", [])
        ):
            raise HTTPException(status_code=422, detail="INVALID_INPUT")

    if selection.scene_id is not None:
        scene = next(
            (item for item in load_scenes(db) if item["scene_id"] == selection.scene_id),
            None,
        )
        if scene is None or scene.get("status") != "published":
            raise HTTPException(status_code=422, detail="INVALID_INPUT")
        if not any(
            hotspot.get("sku_id") == selection.sku_id for hotspot in scene.get("hotspots", [])
        ):
            raise HTTPException(status_code=422, detail="INVALID_INPUT")

    return product, sku, craft


def load_scene_context(scene_id: str | None, db: Session | None = None) -> dict[str, Any] | None:
    if scene_id is None:
        return None
    return next((item for item in load_scenes(db) if item["scene_id"] == scene_id), None)


def make_rule_advice(sku: dict[str, Any], craft: dict | None, scene: dict | None) -> dict[str, str]:
    color = sku["color_name"]
    tags = set(scene.get("tags", [])) if scene else set()
    neckline = "露出领口线条"

    if "通勤" in tags:
        hair, makeup, accessories = "低马尾", "自然雾面妆", "简洁金属耳饰"
    elif "休闲" in tags:
        hair, makeup, accessories = "自然披发", "清透日常妆", "小巧耳钉"
    else:
        hair, makeup, accessories = "低马尾", "清透日常妆", "简洁耳钉"

    if "蓝" in color:
        makeup = "淡玫瑰色唇妆" if "通勤" not in tags else makeup
        accessories = "银色耳钉" if "通勤" not in tags else accessories
    elif "驼" in color or "棕" in color:
        makeup = "暖调裸妆" if "通勤" not in tags else makeup
        accessories = "细金色耳饰" if "通勤" not in tags else accessories

    craft_clause = f"，{craft['name']}作为局部点缀" if craft else ""
    scene_clause = f"，呼应“{'、'.join(sorted(tags))}”场景" if tags else ""
    reason = f"{hair}{neckline}，{accessories}与{color}协调{craft_clause}{scene_clause}。"
    return {
        "hair": hair,
        "makeup": makeup,
        "accessories": accessories,
        "reason": reason,
    }


def utc_iso(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def serialize_advice(record: AdviceRecord) -> dict[str, Any]:
    return {
        "advice_id": record.advice_id,
        "selection": {
            "sku_id": record.sku_id,
            "craft_id": record.craft_id,
            "scene_id": record.scene_id,
        },
        "hair": record.hair,
        "makeup": record.makeup,
        "accessories": record.accessories,
        "reason": record.reason,
        "source": record.source,
        "fallback": record.fallback,
        "created_at": utc_iso(record.created_at),
    }


@router.post("/stylist", status_code=201)
def create_advice(
    selection: SelectionInput,
    request: Request,
    user_id: str = Depends(require_user),
) -> dict[str, Any]:
    with request.app.state.session_factory() as db:
        product, sku, craft = resolve_selection(selection, db)
        scene = load_scene_context(selection.scene_id, db)
    settings = get_settings()
    source = "rules"
    fallback = "disabled"
    try:
        advice = get_model_advice(
            settings,
            product=product,
            sku=sku,
            craft=craft,
            scene=scene,
        )
        source = "model"
        fallback = None
    except ModelCallError as error:
        advice = make_rule_advice(sku, craft, scene)
        fallback = error.reason
    record = AdviceRecord(
        advice_id=f"a_{secrets.token_urlsafe(12)}",
        user_id=user_id,
        sku_id=selection.sku_id,
        craft_id=selection.craft_id,
        scene_id=selection.scene_id,
        hair=advice["hair"],
        makeup=advice["makeup"],
        accessories=advice["accessories"],
        reason=advice["reason"],
        source=source,
        fallback=fallback,
    )
    with request.app.state.session_factory() as db:
        db.add(record)
        db.commit()
        db.refresh(record)
    return serialize_advice(record)


@router.get("/stylist/{advice_id}")
def get_advice(
    advice_id: str,
    request: Request,
    user_id: str = Depends(require_user),
) -> dict[str, Any]:
    with request.app.state.session_factory() as db:
        record = db.scalar(
            select(AdviceRecord).where(
                AdviceRecord.advice_id == advice_id,
                AdviceRecord.user_id == user_id,
            )
        )
    if record is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    return serialize_advice(record)
