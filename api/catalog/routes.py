import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request

from core.sessions import COOKIE_NAME, active_user_id

EXAMPLE_PATH = Path(__file__).parents[1] / "../contracts/examples/products.json"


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


def load_products() -> list[dict[str, Any]]:
    with EXAMPLE_PATH.resolve().open(encoding="utf-8") as source:
        return json.load(source)["items"]


def find_product(product_id: str) -> dict[str, Any]:
    for product in load_products():
        if product["product_id"] == product_id:
            return product
    raise HTTPException(status_code=404, detail="NOT_FOUND")


@router.get("/products")
def list_products() -> dict[str, Any]:
    return {"items": load_products(), "next_cursor": None}


@router.get("/products/{product_id}")
def get_product(product_id: str) -> dict[str, Any]:
    return find_product(product_id)
