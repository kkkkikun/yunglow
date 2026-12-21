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


def test_design_and_quote_use_server_catalog_prices_and_are_user_scoped(tmp_path):
    database_url = f"sqlite:///{tmp_path / 'design-quote.db'}"
    app = create_app(database_url)
    Base.metadata.create_all(app.state.session_factory.kw["bind"])

    with TestClient(app) as client:
        assert (
            client.post(
                "/api/v1/sessions", json={}, headers={"Origin": "http://testserver"}
            ).status_code
            == 201
        )

        design_response = client.post(
            "/api/v1/designs",
            json={"sku_id": "test-crewneck-blue-m", "craft_id": "test-leaf-embroidery"},
            headers={"Origin": "http://testserver"},
        )
        assert design_response.status_code == 201
        design = design_response.json()
        assert design["product_version"] == 1
        assert design["created_at"].endswith("Z")
        assert client.get(f"/api/v1/designs/{design['design_id']}").json() == design

        quote_response = client.post(
            "/api/v1/quotes",
            json={"design_id": design["design_id"], "total_fen": 1},
            headers={"Origin": "http://testserver"},
        )
        assert quote_response.status_code == 422

        quote_response = client.post(
            "/api/v1/quotes",
            json={"design_id": design["design_id"]},
            headers={"Origin": "http://testserver"},
        )
        quote = quote_response.json()
        assert quote_response.status_code == 201
        assert quote["base_fen"] == 10000
        assert quote["extra_fen"] == 500
        assert quote["total_fen"] == 10500
        assert quote["currency"] == "CNY"
        assert quote["expires_at"].endswith("Z")

        assert (
            client.delete("/api/v1/sessions", headers={"Origin": "http://testserver"}).status_code
            == 204
        )
        assert (
            client.post(
                "/api/v1/sessions", json={}, headers={"Origin": "http://testserver"}
            ).status_code
            == 201
        )
        assert client.get(f"/api/v1/designs/{design['design_id']}").status_code == 404


def test_invalid_selection_is_rejected_without_saving_design(tmp_path):
    app = create_app(f"sqlite:///{tmp_path / 'invalid-design.db'}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])

    with TestClient(app) as client:
        client.post("/api/v1/sessions", json={}, headers={"Origin": "http://testserver"})
        response = client.post(
            "/api/v1/designs",
            json={"sku_id": "test-crewneck-blue-m", "craft_id": "not-allowed"},
            headers={"Origin": "http://testserver"},
        )
        assert response.status_code == 422
        assert response.json()["code"] == "INVALID_INPUT"

        unknown_sku = client.post(
            "/api/v1/designs",
            json={"sku_id": "missing-sku"},
            headers={"Origin": "http://testserver"},
        )
        assert unknown_sku.status_code == 422
        assert unknown_sku.json()["code"] == "INVALID_INPUT"


@pytest.mark.parametrize(
    ("scene_id", "sku_id", "expected"),
    [
        ("test-scene-a-blue-casual", "test-crewneck-blue-m", 201),
        ("missing-scene", "test-crewneck-blue-m", 422),
        ("test-scene-a-blue-casual", "test-crewneck-camel-m", 422),
    ],
)
def test_design_accepts_only_published_scenes_bound_to_selected_sku(
    tmp_path, scene_id, sku_id, expected
):
    app = create_app(f"sqlite:///{tmp_path / 'scene-design.db'}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    with TestClient(app) as client:
        client.post("/api/v1/sessions", headers={"Origin": "http://testserver"})
        response = client.post(
            "/api/v1/designs",
            headers={"Origin": "http://testserver"},
            json={"sku_id": sku_id, "scene_id": scene_id},
        )

    assert response.status_code == expected


def test_design_rejects_unpublished_scene(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "design.routes.load_scenes",
        lambda db=None: [
            {
                "scene_id": "test-scene-a-blue-casual",
                "status": "draft",
                "hotspots": [{"sku_id": "test-crewneck-blue-m"}],
            }
        ],
    )
    app = create_app(f"sqlite:///{tmp_path / 'draft-scene-design.db'}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    with TestClient(app) as client:
        client.post("/api/v1/sessions", headers={"Origin": "http://testserver"})
        response = client.post(
            "/api/v1/designs",
            headers={"Origin": "http://testserver"},
            json={"sku_id": "test-crewneck-blue-m", "scene_id": "test-scene-a-blue-casual"},
        )

    assert response.status_code == 422


def test_concurrent_stage_cleanup_is_idempotent(db):
    """大屏重复清场时，两个请求都应成功且原会话不可复用。"""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from core.sessions import active_user_id

    token, _, _ = create_or_reuse_session(db, None, 24)
    engine = db.get_bind()
    ready = Barrier(6)

    def finish(_):
        with Session(engine) as session:
            ready.wait(timeout=5)
            revoke_session(session, token)

    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(finish, range(6)))
    assert active_user_id(db, token) is None
