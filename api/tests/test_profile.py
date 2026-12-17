from fastapi.testclient import TestClient

from core.database import Base
from main import create_app

ORIGIN = {"Origin": "http://testserver"}


def make_client(tmp_path, name: str = "profile.db") -> TestClient:
    app = create_app(f"sqlite:///{tmp_path / name}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    client = TestClient(app)
    response = client.post("/api/v1/sessions", json={}, headers=ORIGIN)
    assert response.status_code == 201
    return client


def test_preferences_persist_and_delete_resets_inferred_feed_state(tmp_path):
    with make_client(tmp_path) as client:
        default = client.get("/api/v1/me/profile")
        assert default.status_code == 200
        assert default.json() == {
            "colors": [],
            "styles": [],
            "occasions": [],
            "budget_max_fen": None,
        }

        preferences = {
            "colors": ["暖驼"],
            "styles": ["简约"],
            "occasions": ["通勤"],
            "budget_max_fen": 120000,
        }
        updated = client.put("/api/v1/me/profile", json=preferences, headers=ORIGIN)
        assert updated.status_code == 200
        assert updated.json() == preferences
        assert client.get("/api/v1/me/profile").json() == preferences

        liked_scene = "test-scene-a-blue-casual"
        event = client.post(
            "/api/v1/events",
            json={"event_id": "event-profile-reset", "type": "like", "scene_id": liked_scene},
            headers=ORIGIN,
        )
        assert event.status_code == 201
        before_clear = client.get("/api/v1/feed?limit=1")
        assert before_clear.status_code == 200
        assert before_clear.json()["next_cursor"]

        favorite = client.put(
            "/api/v1/me/favorites/product/test-cashmere-crewneck",
            headers=ORIGIN,
        )
        assert favorite.status_code == 201

        cleared = client.delete("/api/v1/me/profile", headers=ORIGIN)
        assert cleared.status_code == 204
        assert client.get("/api/v1/me/profile").json() == {
            "colors": [],
            "styles": [],
            "occasions": [],
            "budget_max_fen": None,
        }
        assert client.get("/api/v1/me/favorites").json()["items"] == [favorite.json()]

        stale_page = client.get(
            "/api/v1/feed",
            params={"limit": 1, "cursor": before_clear.json()["next_cursor"]},
        )
        assert stale_page.status_code == 400
        assert stale_page.json()["code"] == "BAD_CURSOR"

        reset_feed = client.get("/api/v1/feed")
        assert liked_scene in {scene["scene_id"] for scene in reset_feed.json()["items"]}
        next_event = client.post(
            "/api/v1/events",
            json={
                "event_id": "event-profile-reset-2",
                "type": "like",
                "scene_id": liked_scene,
            },
            headers=ORIGIN,
        )
        assert next_event.status_code == 201
        assert next_event.json()["revision"] > event.json()["revision"]


def test_favorites_are_idempotent_and_private_targets_stay_user_scoped(tmp_path):
    database = tmp_path / "favorites.db"
    app = create_app(f"sqlite:///{database}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])

    first = TestClient(app)
    second = TestClient(app)
    try:
        first_session = first.post("/api/v1/sessions", json={}, headers=ORIGIN)
        second_session = second.post("/api/v1/sessions", json={}, headers=ORIGIN)
        assert first_session.status_code == second_session.status_code == 201

        design = first.post(
            "/api/v1/designs",
            json={"sku_id": "test-crewneck-blue-m"},
            headers=ORIGIN,
        ).json()
        advice = first.post(
            "/api/v1/stylist",
            json={"sku_id": "test-crewneck-blue-m"},
            headers=ORIGIN,
        ).json()
        targets = [
            ("product", "test-cashmere-crewneck"),
            ("scene", "test-scene-a-blue-casual"),
            ("design", design["design_id"]),
            ("advice", advice["advice_id"]),
        ]

        for kind, target_id in targets:
            path = f"/api/v1/me/favorites/{kind}/{target_id}"
            created = first.put(path, headers=ORIGIN)
            repeated = first.put(path, headers=ORIGIN)
            assert created.status_code == 201
            assert repeated.status_code == 200
            assert repeated.json() == created.json()

        all_favorites = first.get("/api/v1/me/favorites")
        assert all_favorites.status_code == 200
        assert {item["kind"] for item in all_favorites.json()["items"]} == {
            "product",
            "scene",
            "design",
            "advice",
        }
        assert len(first.get("/api/v1/me/favorites?kind=design").json()["items"]) == 1

        for kind, target_id in targets[2:]:
            response = second.put(
                f"/api/v1/me/favorites/{kind}/{target_id}",
                headers=ORIGIN,
            )
            assert response.status_code == 404

        missing = first.put("/api/v1/me/favorites/product/missing-product", headers=ORIGIN)
        assert missing.status_code == 404

        path = f"/api/v1/me/favorites/{targets[0][0]}/{targets[0][1]}"
        assert first.delete(path, headers=ORIGIN).status_code == 204
        assert first.delete(path, headers=ORIGIN).status_code == 204
        assert first.get("/api/v1/me/favorites?kind=product").json()["items"] == []
    finally:
        first.close()
        second.close()


def test_profile_rejects_unknown_fields_duplicate_preferences_and_other_users(tmp_path):
    app = create_app(f"sqlite:///{tmp_path / 'profile-isolation.db'}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    first = TestClient(app)
    second = TestClient(app)
    try:
        assert first.post("/api/v1/sessions", json={}, headers=ORIGIN).status_code == 201
        assert second.post("/api/v1/sessions", json={}, headers=ORIGIN).status_code == 201

        invalid = first.put(
            "/api/v1/me/profile",
            json={"colors": ["蓝", "蓝"], "styles": [], "occasions": []},
            headers=ORIGIN,
        )
        assert invalid.status_code == 422

        unknown = first.put(
            "/api/v1/me/profile",
            json={
                "colors": [],
                "styles": [],
                "occasions": [],
                "budget_max_fen": None,
                "user_id": "someone-else",
            },
            headers=ORIGIN,
        )
        assert unknown.status_code == 422
        changed = first.put(
            "/api/v1/me/profile",
            json={"colors": ["蓝"], "styles": [], "occasions": []},
            headers=ORIGIN,
        )
        assert changed.status_code == 200
        assert second.get("/api/v1/me/profile").json() == {
            "colors": [],
            "styles": [],
            "occasions": [],
            "budget_max_fen": None,
        }
    finally:
        first.close()
        second.close()
