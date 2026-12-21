from typing import Any

from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session

from catalog.service import load_catalog
from core.sessions import COOKIE_NAME, active_user_id


def require_user(
    request: Request,
    token: str | None = Cookie(default=None, alias=COOKIE_NAME),
) -> str:
    with request.app.state.session_factory() as db:
        user_id = active_user_id(db, token)
    if user_id is None:
        raise HTTPException(status_code=401, detail="LOGIN_REQUIRED")
    return user_id


router = APIRouter(tags=["catalog"], dependencies=[Depends(require_user)])


def load_products(db: Session | None = None) -> list[dict[str, Any]]:
    return list(load_catalog(db).products.values())


def find_product(product_id: str, db: Session | None = None) -> dict[str, Any]:
    product = load_catalog(db).products.get(product_id)
    if product is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    return product


def find_sku(
    sku_id: str, db: Session | None = None
) -> tuple[dict[str, Any], dict[str, Any]] | None:
    return load_catalog(db).find_sku(sku_id)


@router.get("/products")
def list_products(
    request: Request,
    cursor: str | None = Query(default=None, min_length=1, max_length=64),
    limit: int = Query(default=20, ge=1, le=50),
) -> dict[str, Any]:
    with request.app.state.session_factory() as db:
        products = load_catalog(db).products
    ids = sorted(products)
    if cursor is not None and cursor not in products:
        raise HTTPException(status_code=400, detail="BAD_CURSOR")
    offset = ids.index(cursor) + 1 if cursor is not None else 0
    selected = ids[offset : offset + limit]
    next_cursor = selected[-1] if offset + len(selected) < len(ids) else None
    return {
        "items": [_public_product(products[product_id]) for product_id in selected],
        "next_cursor": next_cursor,
    }


@router.get("/products/{product_id}")
def get_product(product_id: str, request: Request) -> dict[str, Any]:
    with request.app.state.session_factory() as db:
        return _public_product(find_product(product_id, db))


def _public_product(product: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in product.items() if key != "merchant_id"}
