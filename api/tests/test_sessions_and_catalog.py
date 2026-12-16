import json
import os
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from catalog.routes import find_product
from core.config import get_settings
from core.database import Base
from core.sessions import create_or_reuse_session, revoke_session
from main import create_app


@pytest.fixture
def db(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


def test_anonymous_session_reuses_and_revokes_identity(db):
    token, user_id, created = create_or_reuse_session(db, None, 24)
    assert created is True

    same_token, same_user_id, created_again = create_or_reuse_session(db, token, 24)
    assert created_again is False
    assert same_token == token
    assert same_user_id == user_id

    revoke_session(db, token)
    new_token, new_user_id, created_after_revoke = create_or_reuse_session(db, token, 24)
    assert created_after_revoke is True
    assert new_token != token
    assert new_user_id != user_id


def test_fixture_product_has_two_labeled_test_colors():
    product = find_product("test-cashmere-crewneck")

    assert product["authorized"] is True
    assert len(product["skus"]) == 2
    assert {sku["color_name"] for sku in product["skus"]} == {"测试蓝", "测试驼"}
    assert all(sku["image_kind"] == "real_photo" for sku in product["skus"])


def test_shared_contract_examples_keep_ids_and_price_consistent():
    example_dir = Path(__file__).parents[2] / "contracts" / "examples"

    def load(name):
        return json.loads((example_dir / name).read_text(encoding="utf-8"))

    products = load("products.json")
    product = products["items"][0]
    selection = load("selection.json")
    sku = load("sku.json")
    design = load("design.json")
    quote = load("quote.json")
    advice = load("advice.json")
    order = load("order.json")

    assert products["next_cursor"] is None
    assert sku["sku_id"] == selection["sku_id"] == design["sku_id"]
    assert selection["craft_id"] in sku["allowed_craft_ids"]
    assert design["craft_id"] == selection["craft_id"]
    assert quote["design_id"] == design["design_id"]
    assert quote["total_fen"] == quote["base_fen"] + quote["extra_fen"]
    assert advice["selection"] == selection
    assert order["quote_id"] == quote["quote_id"]
    assert order["snapshot"]["design_id"] == design["design_id"]
    assert order["snapshot"]["sku_id"] == sku["sku_id"]
    assert order["snapshot"]["product_id"] == product["product_id"]
    assert order["snapshot"]["total_fen"] == quote["total_fen"]


def test_unknown_product_is_not_found():
    with pytest.raises(HTTPException) as error:
        find_product("missing")

    assert error.value.status_code == 404


def test_session_routes_protect_catalog_and_revoke_old_identity(tmp_path):
    database_url = f"sqlite:///{tmp_path / 'api.db'}"
    app = create_app(database_url)
    Base.metadata.create_all(app.state.session_factory.kw["bind"])

    with TestClient(app) as client:
        unauthorized = client.get("/api/v1/products")
        assert unauthorized.status_code == 401
        assert unauthorized.json()["code"] == "LOGIN_REQUIRED"

        blocked = client.post(
            "/api/v1/sessions",
            json={},
            headers={"Origin": "https://untrusted.example"},
        )
        assert blocked.status_code == 403

        created = client.post("/api/v1/sessions", json={}, headers={"Origin": "http://testserver"})
        assert created.status_code == 201
        original_user_id = created.json()["user_id"]
        old_cookie = created.cookies["yunglow_session"]
        assert client.get("/api/v1/products").status_code == 200
        assert client.get("/api/v1/products/test-cashmere-crewneck").status_code == 200
        assert (
            client.post(
                "/api/v1/sessions", json={}, headers={"Origin": "http://testserver"}
            ).status_code
            == 200
        )

        assert (
            client.delete("/api/v1/sessions", headers={"Origin": "http://testserver"}).status_code
            == 204
        )
        client.cookies.set("yunglow_session", old_cookie)
        assert client.get("/api/v1/products").status_code == 401

        renewed = client.post("/api/v1/sessions", json={}, headers={"Origin": "http://testserver"})
        assert renewed.status_code == 201
        assert renewed.json()["user_id"] != original_user_id


def test_anonymous_session_survives_app_restart_after_migration(tmp_path):
    database_url = f"sqlite:///{tmp_path / 'persistent.db'}"
    previous_database_url = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = database_url
    get_settings.cache_clear()

    try:
        command.upgrade(Config("alembic.ini"), "head")
        first_app = create_app(database_url)

        with TestClient(first_app) as client:
            created = client.post(
                "/api/v1/sessions", json={}, headers={"Origin": "http://testserver"}
            )
            user_id = created.json()["user_id"]
            token = created.cookies["yunglow_session"]

        restarted_app = create_app(database_url)
        with TestClient(restarted_app) as client:
            response = client.post(
                "/api/v1/sessions",
                json={},
                headers={
                    "Cookie": f"yunglow_session={token}",
                    "Origin": "http://testserver",
                },
            )
            assert response.status_code == 200
            assert response.json()["user_id"] == user_id
            assert client.get("/api/v1/products").status_code == 200
    finally:
        if previous_database_url is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = previous_database_url
        get_settings.cache_clear()
