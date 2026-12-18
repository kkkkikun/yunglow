import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from core.config import get_settings
from core.models import AdviceRecord, DesignRecord
from main import create_app

ORIGIN = {"Origin": "http://testserver"}


@pytest.fixture
def app_db(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'profile.db'}"
    monkeypatch.setenv("DATABASE_URL", url)
    get_settings.cache_clear()
    try:
        command.upgrade(Config("alembic.ini"), "head")
        yield create_app(url)
    finally:
        get_settings.cache_clear()


def login(client) -> str:
    response = client.post("/api/v1/sessions", headers=ORIGIN)
    assert response.status_code == 201
    return response.json()["user_id"]


def seed_owned_records(app, user_id: str) -> None:
    with app.state.session_factory.begin() as db:
        db.add(
            DesignRecord(
                design_id="d-y16-1",
                user_id=user_id,
                sku_id="sku-y16",
                craft_id=None,
                scene_id=None,
                product_version=1,
            )
        )
        db.add(
            AdviceRecord(
                advice_id="a-y16-1",
                user_id=user_id,
                sku_id="sku-y16",
                craft_id=None,
                scene_id=None,
                hair="低马尾",
                makeup="淡妆",
                accessories="简洁耳钉",
                reason="测试建议",
                source="rules",
                fallback="disabled",
            )
        )


def test_profile_defaults_put_and_validation(app_db):
    with TestClient(app_db) as client:
        login(client)
        assert client.get("/api/v1/me/profile").json() == {
            "colors": [],
            "styles": [],
            "occasions": [],
            "budget_max_fen": None,
        }
        saved = client.put(
            "/api/v1/me/profile",
            headers=ORIGIN,
            json={
                "colors": [" 测试蓝 ", "测试蓝", ""],
                "styles": ["简约"],
                "occasions": ["通勤"],
                "budget_max_fen": 129900,
            },
        )
        assert saved.status_code == 200
        assert saved.json() == {
            "colors": ["测试蓝"],
            "styles": ["简约"],
            "occasions": ["通勤"],
            "budget_max_fen": 129900,
        }
        assert client.get("/api/v1/me/profile").json() == saved.json()
        assert (
            client.put(
                "/api/v1/me/profile",
                headers=ORIGIN,
                json={"colors": [], "styles": [], "occasions": [], "unknown": 1},
            ).status_code
            == 422
        )
        assert (
            client.put(
                "/api/v1/me/profile",
                headers=ORIGIN,
                json={"colors": [], "styles": [], "occasions": [], "budget_max_fen": -1},
            ).status_code
            == 422
        )


def test_favorites_four_kinds_idempotent_and_filter(app_db):
    with TestClient(app_db) as client:
        user_id = login(client)
        seed_owned_records(app_db, user_id)
        product_id = client.get("/api/v1/products").json()["items"][0]["product_id"]
        scene_id = client.get("/api/v1/feed").json()["items"][0]["scene_id"]
        targets = [
            ("scene", scene_id),
            ("product", product_id),
            ("design", "d-y16-1"),
            ("advice", "a-y16-1"),
        ]
        for kind, target_id in targets:
            first = client.put(f"/api/v1/me/favorites/{kind}/{target_id}", headers=ORIGIN)
            assert first.status_code == 200, first.text
            assert first.json()["kind"] == kind
            assert first.json()["target_id"] == target_id
            again = client.put(f"/api/v1/me/favorites/{kind}/{target_id}", headers=ORIGIN)
            assert again.status_code == 200
            assert again.json()["created_at"] == first.json()["created_at"]

        items = client.get("/api/v1/me/favorites").json()["items"]
        assert {(row["kind"], row["target_id"]) for row in items} == set(targets)
        only = client.get("/api/v1/me/favorites", params={"kind": "design"}).json()["items"]
        assert [row["target_id"] for row in only] == ["d-y16-1"]

        assert client.put("/api/v1/me/favorites/scene/nope", headers=ORIGIN).status_code == 404
        assert client.put("/api/v1/me/favorites/bogus/x", headers=ORIGIN).status_code == 422

        assert (
            client.delete("/api/v1/me/favorites/design/d-y16-1", headers=ORIGIN).status_code == 204
        )
        assert (
            client.delete("/api/v1/me/favorites/design/d-y16-1", headers=ORIGIN).status_code == 204
        )
        remaining = client.get("/api/v1/me/favorites").json()["items"]
        assert all(row["target_id"] != "d-y16-1" for row in remaining)


def test_favorites_isolated_and_anonymous_rejected(app_db):
    with TestClient(app_db) as owner, TestClient(app_db) as other:
        owner_id = login(owner)
        seed_owned_records(app_db, owner_id)
        login(other)
        assert other.put("/api/v1/me/favorites/design/d-y16-1", headers=ORIGIN).status_code == 404
        assert other.put("/api/v1/me/favorites/advice/a-y16-1", headers=ORIGIN).status_code == 404
        assert other.get("/api/v1/me/favorites").json()["items"] == []
        assert other.get("/api/v1/me/profile").status_code == 200

    with TestClient(app_db) as anonymous:
        response = anonymous.get("/api/v1/me/profile")
        assert response.status_code == 401
        assert response.json()["code"] == "LOGIN_REQUIRED"


def test_clear_profile_keeps_favorites_and_resets_behavior(app_db):
    with TestClient(app_db) as client:
        login(client)
        scene_id = client.get("/api/v1/feed").json()["items"][0]["scene_id"]
        client.put(
            "/api/v1/me/profile",
            headers=ORIGIN,
            json={"colors": ["测试蓝"], "styles": [], "occasions": [], "budget_max_fen": None},
        )
        liked = client.post(
            "/api/v1/events",
            headers=ORIGIN,
            json={"event_id": "evt-y16-1", "type": "like", "scene_id": scene_id},
        )
        assert liked.status_code == 201
        client.put(f"/api/v1/me/favorites/scene/{scene_id}", headers=ORIGIN)
        sku = next(
            sku
            for item in client.get("/api/v1/products").json()["items"]
            for sku in item["skus"]
            if sku.get("stock", 0) > 0
        )
        allowed = sku.get("allowed_craft_ids") or []
        design = client.post(
            "/api/v1/designs",
            headers=ORIGIN,
            json={"sku_id": sku["sku_id"], "craft_id": allowed[0] if allowed else None},
        )
        assert design.status_code == 201, design.text
        quote = client.post(
            "/api/v1/quotes",
            headers=ORIGIN,
            json={"design_id": design.json()["design_id"]},
        )
        assert quote.status_code == 201, quote.text
        order = client.post(
            "/api/v1/orders",
            headers={**ORIGIN, "Idempotency-Key": "y16-clear-1"},
            json={"quote_id": quote.json()["quote_id"]},
        )
        assert order.status_code == 201, order.text
        order_no = order.json()["order_no"]

        feed_after = client.get("/api/v1/feed", params={"limit": 50}).json()["items"]
        assert scene_id not in [row["scene_id"] for row in feed_after]

        assert client.delete("/api/v1/me/profile", headers=ORIGIN).status_code == 204
        assert client.get("/api/v1/me/profile").json() == {
            "colors": [],
            "styles": [],
            "occasions": [],
            "budget_max_fen": None,
        }
        favorites = client.get("/api/v1/me/favorites").json()["items"]
        assert [(row["kind"], row["target_id"]) for row in favorites] == [("scene", scene_id)]
        orders = client.get("/api/v1/orders").json()["items"]
        assert [row["order_no"] for row in orders] == [order_no]
        feed_reset = client.get("/api/v1/feed", params={"limit": 50}).json()["items"]
        assert scene_id in [row["scene_id"] for row in feed_reset]
