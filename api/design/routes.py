import secrets
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from catalog.routes import find_product, require_user
from core.models import DesignRecord, QuoteRecord

router = APIRouter(tags=["design"])


class SelectionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sku_id: str = Field(min_length=1)
    craft_id: str | None = None
    scene_id: str | None = None


class QuoteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    design_id: str = Field(min_length=1)


def not_found() -> HTTPException:
    return HTTPException(status_code=404, detail="NOT_FOUND")


def validate_selection(selection: SelectionInput) -> tuple[dict, dict, dict | None]:
    product = find_product("test-cashmere-crewneck")
    if not product["authorized"]:
        raise HTTPException(status_code=409, detail="REVIEW_REQUIRED")
    sku = next((item for item in product["skus"] if item["sku_id"] == selection.sku_id), None)
    if sku is None:
        raise HTTPException(status_code=422, detail="INVALID_INPUT")
    if sku["stock"] <= 0:
        raise HTTPException(status_code=409, detail="SOLD_OUT")
    if selection.craft_id is not None:
        craft = next(
            (item for item in product["crafts"] if item["craft_id"] == selection.craft_id),
            None,
        )
        if (
            craft is None
            or not craft["enabled"]
            or craft["craft_id"] not in sku["allowed_craft_ids"]
        ):
            raise HTTPException(status_code=422, detail="INVALID_INPUT")
    else:
        craft = None
    if selection.scene_id is not None:
        raise HTTPException(status_code=422, detail="INVALID_INPUT")
    return product, sku, craft


def utc_iso(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


@router.post("/designs", status_code=201)
def create_design(
    selection: SelectionInput,
    request: Request,
    response: Response,
    user_id: str = Depends(require_user),
) -> dict:
    product, _, _ = validate_selection(selection)
    design_id = f"d_{secrets.token_urlsafe(12)}"
    with request.app.state.session_factory() as db:
        record = DesignRecord(
            design_id=design_id,
            user_id=user_id,
            sku_id=selection.sku_id,
            craft_id=selection.craft_id,
            scene_id=selection.scene_id,
            product_version=product["version"],
        )
        db.add(record)
        db.commit()
        db.refresh(record)
    response.status_code = 201
    return {
        "design_id": record.design_id,
        "sku_id": record.sku_id,
        "craft_id": record.craft_id,
        "scene_id": record.scene_id,
        "product_version": record.product_version,
        "created_at": utc_iso(record.created_at),
    }


@router.get("/designs/{design_id}")
def get_design(
    design_id: str,
    request: Request,
    user_id: str = Depends(require_user),
) -> dict:
    with request.app.state.session_factory() as db:
        record = db.scalar(
            select(DesignRecord).where(
                DesignRecord.design_id == design_id,
                DesignRecord.user_id == user_id,
            )
        )
    if record is None:
        raise not_found()
    return {
        "design_id": record.design_id,
        "sku_id": record.sku_id,
        "craft_id": record.craft_id,
        "scene_id": record.scene_id,
        "product_version": record.product_version,
        "created_at": utc_iso(record.created_at),
    }


@router.post("/quotes", status_code=201)
def create_quote(
    body: QuoteInput,
    request: Request,
    user_id: str = Depends(require_user),
) -> dict:
    with request.app.state.session_factory() as db:
        design = db.scalar(
            select(DesignRecord).where(
                DesignRecord.design_id == body.design_id,
                DesignRecord.user_id == user_id,
            )
        )
        if design is None:
            raise not_found()
        selection = SelectionInput(
            sku_id=design.sku_id,
            craft_id=design.craft_id,
            scene_id=design.scene_id,
        )
        product, sku, craft = validate_selection(selection)
        if product["version"] != design.product_version:
            raise HTTPException(status_code=409, detail="REQUOTE")
        base_fen = sku["base_fen"]
        extra_fen = craft["extra_fen"] if craft else 0
        expires_at = datetime.now(UTC) + timedelta(minutes=15)
        quote = QuoteRecord(
            quote_id=f"q_{secrets.token_urlsafe(12)}",
            design_id=design.design_id,
            user_id=user_id,
            product_version=product["version"],
            base_fen=base_fen,
            extra_fen=extra_fen,
            total_fen=base_fen + extra_fen,
            expires_at=expires_at,
        )
        db.add(quote)
        db.commit()
        db.refresh(quote)
    return {
        "quote_id": quote.quote_id,
        "design_id": quote.design_id,
        "product_version": quote.product_version,
        "base_fen": quote.base_fen,
        "extra_fen": quote.extra_fen,
        "total_fen": quote.total_fen,
        "currency": "CNY",
        "expires_at": utc_iso(quote.expires_at),
    }
