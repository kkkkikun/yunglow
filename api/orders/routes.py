from datetime import UTC, datetime
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from catalog.routes import require_user
from catalog.service import load_catalog
from core.config import get_settings
from core.models import DesignRecord, QuoteRecord
from design.routes import (
    EMBROIDERY_TEXT_EXTRA_FEN,
    SelectionInput,
    not_found,
    utc_iso,
    validate_selection,
)
from orders.models import OrderKey, OrderRecord

router = APIRouter(tags=["orders"])


class OrderInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    quote_id: str = Field(min_length=1, max_length=64)


def encode_order(order: OrderRecord) -> dict:
    return {
        "order_no": order.order_no,
        "quote_id": order.quote_id,
        "created_at": utc_iso(order.created_at),
        "is_demo": True,
        "status": "demo_created",
        "snapshot": order.snapshot,
    }


def requote() -> HTTPException:
    return HTTPException(status_code=409, detail="REQUOTE")


def build_snapshot(db: Session, quote: QuoteRecord, user_id: str) -> dict:
    design = db.scalar(
        select(DesignRecord).where(
            DesignRecord.design_id == quote.design_id, DesignRecord.user_id == user_id
        )
    )
    if design is None:
        raise not_found()
    expires_at = quote.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if expires_at <= datetime.now(UTC):
        raise requote()
    try:
        product, sku, craft = validate_selection(
            SelectionInput(
                sku_id=design.sku_id,
                craft_id=design.craft_id,
                scene_id=design.scene_id,
                embroidery_text=design.embroidery_text,
                embroidery_position=design.embroidery_position,
                embroidery_color=design.embroidery_color,
            ),
            db,
        )
    except HTTPException as error:
        if error.detail == "SOLD_OUT":
            raise
        raise requote() from error
    base = sku["base_fen"]
    extra = (craft["extra_fen"] if craft else 0) + (
        EMBROIDERY_TEXT_EXTRA_FEN if design.embroidery_text else 0
    )
    if (
        product["version"] != design.product_version
        or product["version"] != quote.product_version
        or type(base) is not int
        or type(extra) is not int
        or min(base, extra) < 0
        or (base, extra, base + extra) != (quote.base_fen, quote.extra_fen, quote.total_fen)
    ):
        raise requote()
    return {
        "product_id": product["product_id"],
        "sku_id": sku["sku_id"],
        "design_id": design.design_id,
        "name": product["name"],
        "fabric": product["fabric"],
        "size": sku["size"],
        "color_name": sku["color_name"],
        "swatch_hex": sku["swatch_hex"],
        "photo_url": sku["photo_url"],
        "craft_id": craft["craft_id"] if craft else None,
        "craft_name": craft["name"] if craft else None,
        "position": craft["position"] if craft else None,
        "embroidery_text": design.embroidery_text,
        "embroidery_position": design.embroidery_position,
        "embroidery_color": design.embroidery_color,
        "product_version": quote.product_version,
        "base_fen": base,
        "extra_fen": extra,
        "total_fen": base + extra,
        "currency": "CNY",
    }


@router.post("/orders", status_code=201, responses={200: {"description": "Replay"}})
def create_order(
    body: OrderInput,
    request: Request,
    response: Response,
    key: Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=128)],
    user_id: str = Depends(require_user),
) -> dict:
    if not key.strip():
        raise HTTPException(status_code=422, detail="INVALID_INPUT")
    with request.app.state.session_factory.begin() as db:
        # SQLite 先取得写事务，再读取报价与幂等记录，避免并发读后互相抢写。
        db.execute(text("BEGIN IMMEDIATE"))
        binding = db.get(OrderKey, (user_id, key))
        if binding is not None:
            order = db.scalar(
                select(OrderRecord).where(
                    OrderRecord.order_no == binding.order_no, OrderRecord.user_id == user_id
                )
            )
            if order is None:
                raise not_found()
            if order.quote_id != body.quote_id:
                raise HTTPException(status_code=409, detail="IDEMPOTENCY_CONFLICT")
            response.status_code = 200
            return encode_order(order)

        order = db.scalar(
            select(OrderRecord).where(
                OrderRecord.quote_id == body.quote_id, OrderRecord.user_id == user_id
            )
        )
        if order is None:
            quote = db.scalar(
                select(QuoteRecord).where(
                    QuoteRecord.quote_id == body.quote_id, QuoteRecord.user_id == user_id
                )
            )
            if quote is None:
                raise not_found()
            snapshot = build_snapshot(db, quote, user_id)
            product = load_catalog(db).products.get(snapshot["product_id"], {})
            order = OrderRecord(
                order_no=f"DEMO-{uuid4().hex}",
                quote_id=quote.quote_id,
                user_id=user_id,
                merchant_id=product.get("merchant_id") or get_settings().merchant_demo_id,
                snapshot=snapshot,
            )
            db.add(order)
            db.flush()
            response.status_code = 201
        else:
            response.status_code = 200
        # 换键仍绑定原订单；该键之后不能关联另一张报价。
        db.add(OrderKey(user_id=user_id, key=key, order_no=order.order_no))
        return encode_order(order)


@router.get("/orders")
def list_orders(
    request: Request,
    cursor: Annotated[str | None, Query(max_length=64)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    user_id: str = Depends(require_user),
) -> dict:
    query = select(OrderRecord).where(OrderRecord.user_id == user_id)
    with request.app.state.session_factory() as db:
        if cursor is not None:
            before = db.scalar(
                select(OrderRecord.sequence).where(
                    OrderRecord.order_no == cursor, OrderRecord.user_id == user_id
                )
            )
            if before is None:
                raise HTTPException(status_code=400, detail="BAD_CURSOR")
            query = query.where(OrderRecord.sequence < before)
        orders = list(db.scalars(query.order_by(OrderRecord.sequence.desc()).limit(limit + 1)))
    return {
        "items": [encode_order(order) for order in orders[:limit]],
        "next_cursor": orders[limit - 1].order_no if len(orders) > limit else None,
    }


@router.get("/orders/{order_no}")
def get_order(order_no: str, request: Request, user_id: str = Depends(require_user)) -> dict:
    with request.app.state.session_factory() as db:
        order = db.scalar(
            select(OrderRecord).where(
                OrderRecord.order_no == order_no, OrderRecord.user_id == user_id
            )
        )
    if order is None:
        raise not_found()
    return encode_order(order)
