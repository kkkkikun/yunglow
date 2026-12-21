from copy import deepcopy
from datetime import UTC, datetime
from math import isfinite
from typing import Any

from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from catalog.service import load_catalog
from core.config import get_settings
from core.models import MerchantProduct, MerchantScene
from design.routes import utc_iso
from merchant.service import (
    MERCHANT_COOKIE,
    active_merchant_id,
    check_credentials,
    issue_session,
    revoke_session,
)
from orders.models import OrderRecord

router = APIRouter(prefix="/merchant", tags=["merchant"])


class LoginInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=256)


class ProductPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int = Field(ge=1)
    changes: dict[str, Any] = Field(min_length=1)


class SceneReview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int = Field(ge=1)
    hotspots: list[dict[str, Any]]
    status: str = Field(pattern="^(draft|published|rejected)$")


def require_merchant(
    request: Request,
    token: str | None = Cookie(default=None, alias=MERCHANT_COOKIE),
) -> str:
    with request.app.state.session_factory() as db:
        merchant_id = active_merchant_id(db, token)
    if merchant_id is None:
        raise HTTPException(status_code=401, detail="MERCHANT_LOGIN_REQUIRED")
    return merchant_id


def owned_product(db: Session, merchant_id: str, product_id: str) -> MerchantProduct:
    record = db.scalar(
        select(MerchantProduct).where(
            MerchantProduct.product_id == product_id,
            MerchantProduct.merchant_id == merchant_id,
        )
    )
    if record is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    return record


@router.post("/sessions", status_code=201)
def login(body: LoginInput, request: Request, response: Response) -> dict[str, str]:
    merchant_id = check_credentials(body.account, body.password)
    if merchant_id is None:
        raise HTTPException(status_code=401, detail="LOGIN_REQUIRED")
    with request.app.state.session_factory.begin() as db:
        token = issue_session(db, merchant_id)
    settings = get_settings()
    response.set_cookie(
        MERCHANT_COOKIE,
        token,
        httponly=True,
        secure=settings.app_env != "dev",
        samesite="lax",
        max_age=settings.merchant_session_ttl_hours * 3600,
        path="/api/v1/merchant",
    )
    return {"merchant_id": merchant_id}


@router.delete("/sessions", status_code=204)
def logout(
    request: Request,
    response: Response,
    token: str | None = Cookie(default=None, alias=MERCHANT_COOKIE),
) -> Response:
    with request.app.state.session_factory.begin() as db:
        revoke_session(db, token)
    response.delete_cookie(
        MERCHANT_COOKIE,
        path="/api/v1/merchant",
        httponly=True,
        secure=get_settings().app_env != "dev",
        samesite="lax",
    )
    response.status_code = 204
    return response


@router.get("/products")
def list_products(request: Request, merchant_id: str = Depends(require_merchant)) -> dict:
    with request.app.state.session_factory() as db:
        products = list(
            db.scalars(
                select(MerchantProduct)
                .where(MerchantProduct.merchant_id == merchant_id)
                .order_by(MerchantProduct.product_id)
            )
        )
    return {"items": [record.data for record in products], "next_cursor": None}


@router.get("/products/{product_id}")
def get_product(
    product_id: str, request: Request, merchant_id: str = Depends(require_merchant)
) -> dict:
    with request.app.state.session_factory() as db:
        return owned_product(db, merchant_id, product_id).data


@router.patch("/products/{product_id}")
def patch_product(
    product_id: str,
    body: ProductPatch,
    request: Request,
    merchant_id: str = Depends(require_merchant),
) -> dict:
    allowed_top = {"name", "fabric", "skus", "crafts"}
    if set(body.changes) - allowed_top:
        raise HTTPException(status_code=422, detail="INVALID_INPUT")
    with request.app.state.session_factory.begin() as db:
        record = owned_product(db, merchant_id, product_id)
        if record.version != body.version:
            raise HTTPException(status_code=409, detail="VERSION_CONFLICT")
        # 保存变更前快照：商家端全字段提交时，须按值是否真的变化判定外观变化。
        original = deepcopy(record.data)
        product = dict(record.data)
        for field in ("name", "fabric"):
            if field in body.changes:
                value = body.changes[field]
                if not isinstance(value, str) or not value.strip() or len(value) > 128:
                    raise HTTPException(status_code=422, detail="INVALID_INPUT")
                product[field] = value.strip()
        for field, allowed in {
            "skus": {"color_name", "swatch_hex", "base_fen", "stock"},
            "crafts": {"extra_fen", "enabled"},
        }.items():
            if field not in body.changes:
                continue
            entries = body.changes[field]
            if not isinstance(entries, list) or not entries:
                raise HTTPException(status_code=422, detail="INVALID_INPUT")
            catalog_items = product[field]
            id_field = "sku_id" if field == "skus" else "craft_id"
            for change in entries:
                if not isinstance(change, dict) or set(change) - (allowed | {id_field}):
                    raise HTTPException(status_code=422, detail="INVALID_INPUT")
                target = next(
                    (item for item in catalog_items if item[id_field] == change.get(id_field)),
                    None,
                )
                if target is None or len(set(change) - {id_field}) == 0:
                    raise HTTPException(status_code=422, detail="INVALID_INPUT")
                for key, value in change.items():
                    if key == id_field:
                        continue
                    if key in {"base_fen", "extra_fen", "stock"} and (
                        type(value) is not int or value < 0
                    ):
                        raise HTTPException(status_code=422, detail="INVALID_INPUT")
                    if key == "enabled" and type(value) is not bool:
                        raise HTTPException(status_code=422, detail="INVALID_INPUT")
                    if key == "swatch_hex" and (
                        not isinstance(value, str)
                        or len(value) != 7
                        or value[0] != "#"
                        or any(ch not in "0123456789abcdefABCDEF" for ch in value[1:])
                    ):
                        raise HTTPException(status_code=422, detail="INVALID_INPUT")
                    if key == "color_name" and (not isinstance(value, str) or not value.strip()):
                        raise HTTPException(status_code=422, detail="INVALID_INPUT")
                    target[key] = value.strip() if key == "color_name" else value
        product["version"] = record.version + 1
        # 外观变化会使关联灵感退回草稿，价格或库存变化保留审核状态。
        # 商家端每次保存全字段提交，故按与变更前快照的值差异判定，而非看字段是否出现。
        appearance_sku_ids = {
            sku["sku_id"]
            for sku, before in zip(product["skus"], original.get("skus", []), strict=False)
            if sku.get("color_name") != before.get("color_name")
            or sku.get("swatch_hex") != before.get("swatch_hex")
        }
        if product.get("name") != original.get("name") or product.get("fabric") != original.get(
            "fabric"
        ):
            appearance_sku_ids = {sku["sku_id"] for sku in product["skus"]}
        if appearance_sku_ids:
            for scene in db.scalars(
                select(MerchantScene).where(MerchantScene.merchant_id == merchant_id)
            ):
                if any(
                    hotspot.get("sku_id") in appearance_sku_ids
                    for hotspot in scene.data.get("hotspots", [])
                ):
                    scene.data = {**scene.data, "status": "draft", "version": scene.version + 1}
                    scene.version += 1
        result = db.execute(
            update(MerchantProduct)
            .where(
                MerchantProduct.product_id == product_id,
                MerchantProduct.merchant_id == merchant_id,
                MerchantProduct.version == body.version,
            )
            .values(version=body.version + 1, data=product)
        )
        if result.rowcount != 1:
            raise HTTPException(status_code=409, detail="VERSION_CONFLICT")
        db.flush()
    return product


@router.get("/scenes")
def list_scenes(request: Request, merchant_id: str = Depends(require_merchant)) -> dict:
    with request.app.state.session_factory() as db:
        scenes = list(
            db.scalars(
                select(MerchantScene)
                .where(MerchantScene.merchant_id == merchant_id)
                .order_by(MerchantScene.scene_id)
            )
        )
    return {"items": [record.data for record in scenes], "next_cursor": None}


@router.put("/scenes/{scene_id}/review")
def review_scene(
    scene_id: str,
    body: SceneReview,
    request: Request,
    merchant_id: str = Depends(require_merchant),
) -> dict:
    with request.app.state.session_factory.begin() as db:
        record = db.scalar(
            select(MerchantScene).where(
                MerchantScene.scene_id == scene_id, MerchantScene.merchant_id == merchant_id
            )
        )
        if record is None:
            raise HTTPException(status_code=404, detail="NOT_FOUND")
        if record.version != body.version:
            raise HTTPException(status_code=409, detail="VERSION_CONFLICT")
        catalog = load_catalog(db)
        valid_skus = {
            sku["sku_id"]
            for product in catalog.products.values()
            if product.get("merchant_id") == merchant_id
            for sku in product["skus"]
        }
        if body.status == "published":
            if (
                not body.hotspots
                or any(
                    not isinstance(item, dict)
                    or set(item) != {"x", "y", "sku_id"}
                    or type(item.get("x")) not in {int, float}
                    or type(item.get("y")) not in {int, float}
                    or not isfinite(item["x"])
                    or not isfinite(item["y"])
                    or not 0 <= item["x"] <= 1
                    or not 0 <= item["y"] <= 1
                    or item.get("sku_id") not in valid_skus
                    for item in body.hotspots
                )
                or len({item["sku_id"] for item in body.hotspots}) != len(body.hotspots)
                or len({(item["x"], item["y"]) for item in body.hotspots}) != len(body.hotspots)
            ):
                raise HTTPException(status_code=422, detail="INVALID_INPUT")
        now = datetime.now(UTC).isoformat().replace("+00:00", "Z")
        updated_scene = {
            **record.data,
            "version": record.version + 1,
            "hotspots": body.hotspots,
            "status": body.status,
            "reviewer_id": merchant_id,
            "reviewed_at": now,
        }
        result = db.execute(
            update(MerchantScene)
            .where(
                MerchantScene.scene_id == scene_id,
                MerchantScene.merchant_id == merchant_id,
                MerchantScene.version == body.version,
            )
            .values(version=body.version + 1, data=updated_scene)
        )
        if result.rowcount != 1:
            raise HTTPException(status_code=409, detail="VERSION_CONFLICT")
        db.flush()
    return updated_scene


def encode_order(record: OrderRecord) -> dict:
    return {
        "order_no": record.order_no,
        "quote_id": record.quote_id,
        "created_at": utc_iso(record.created_at),
        "is_demo": True,
        "status": "demo_created",
        "snapshot": record.snapshot,
    }


@router.get("/orders")
def list_orders(
    request: Request,
    order_no: str | None = Query(default=None, min_length=1, max_length=64),
    merchant_id: str = Depends(require_merchant),
) -> dict:
    query = select(OrderRecord).where(OrderRecord.merchant_id == merchant_id)
    if order_no:
        query = query.where(OrderRecord.order_no == order_no)
    with request.app.state.session_factory() as db:
        records = list(db.scalars(query.order_by(OrderRecord.sequence.desc()).limit(50)))
    return {"items": [encode_order(record) for record in records], "next_cursor": None}


@router.get("/orders/{order_no}")
def get_order(
    order_no: str, request: Request, merchant_id: str = Depends(require_merchant)
) -> dict:
    with request.app.state.session_factory() as db:
        record = db.scalar(
            select(OrderRecord).where(
                OrderRecord.order_no == order_no,
                OrderRecord.merchant_id == merchant_id,
            )
        )
    if record is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    return encode_order(record)


@router.get("/stats")
def stats(request: Request, merchant_id: str = Depends(require_merchant)) -> dict[str, int]:
    with request.app.state.session_factory() as db:
        published = (
            db.scalar(
                select(func.count())
                .select_from(MerchantProduct)
                .where(
                    MerchantProduct.merchant_id == merchant_id,
                    MerchantProduct.data["status"].as_string() == "published",
                )
            )
            or 0
        )
        records = list(
            db.scalars(select(OrderRecord).where(OrderRecord.merchant_id == merchant_id))
        )
    return {
        "published_count": published,
        "demo_order_count": len(records),
        "demo_order_total_fen": sum(record.snapshot["total_fen"] for record in records),
    }
