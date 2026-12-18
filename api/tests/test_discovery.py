from fastapi.testclient import TestClient
from sqlalchemy import select

from core.database import Base
from core.models import FeedEvent
from main import create_app


def make_client(database_url: str) -> TestClient:
    app = create_app(database_url)
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    return TestClient(app)


def open_session(client: TestClient) -> str:
    response = client.post("/api/v1/sessions", json={}, headers={"Origin": "http://testserver"})
    assert response.status_code == 201
    return response.json()["user_id"]


def test_feed_is_stable_explained_and_likes_reorder_candidates(tmp_path):
    client = make_client(f"sqlite:///{tmp_path / 'feed.db'}")
    with client:
        open_session(client)
        initial = client.get("/api/v1/feed").json()
        assert [scene["scene_id"] for scene in initial["items"]] == [
            "test-scene-a-blue-casual",
            "test-scene-b-camel-formal",
            "test-scene-c-camel-casual",
            "test-scene-d-blue-studio",
            "test-scene-e-camel-studio",
            "test-scene-z-blue-formal",
        ]
        assert initial["items"][0]["reason"] == "测试灵感，按场景编号稳定排序"
        hotspot = initial["items"][0]["hotspots"][0]
        assert hotspot["sku"]["sku_id"] == "test-crewneck-blue-m"
        assert hotspot["sku"]["image_kind"] == "real_photo"

        event = {
            "event_id": "like-1",
            "type": "like",
            "scene_id": "test-scene-a-blue-casual",
        }
        first = client.post("/api/v1/events", json=event, headers={"Origin": "http://testserver"})
        repeated = client.post(
            "/api/v1/events", json=event, headers={"Origin": "http://testserver"}
        )
        assert first.status_code == 201
        assert repeated.status_code == 200
        assert first.json() == repeated.json() == {"event_id": "like-1", "revision": 1}

        reordered = client.get("/api/v1/feed").json()
        assert [scene["scene_id"] for scene in reordered["items"]] == [
            "test-scene-c-camel-casual",
            "test-scene-d-blue-studio",
            "test-scene-z-blue-formal",
            "test-scene-b-camel-formal",
            "test-scene-e-camel-studio",
        ]
        assert reordered["items"][0]["reason"] == "与你喜欢的「休闲」灵感相关"
        assert reordered["items"][1]["reason"] == "与你喜欢的「蓝色」灵感相关"


def test_events_are_user_scoped_and_skip_removes_scene(tmp_path):
    database_url = f"sqlite:///{tmp_path / 'isolated-feed.db'}"
    first = make_client(database_url)
    second = make_client(database_url)
    with first, second:
        first_user_id = open_session(first)
        open_session(second)
        first.post(
            "/api/v1/events",
            json={"event_id": "skip-1", "type": "skip", "scene_id": "test-scene-a-blue-casual"},
            headers={"Origin": "http://testserver"},
        )
        first_ids = {scene["scene_id"] for scene in first.get("/api/v1/feed").json()["items"]}
        second_ids = {scene["scene_id"] for scene in second.get("/api/v1/feed").json()["items"]}
        assert "test-scene-a-blue-casual" not in first_ids
        assert len(second_ids) == 6

        with first.app.state.session_factory() as db:
            events = db.scalars(select(FeedEvent)).all()
        assert len(events) == 1
        assert events[0].user_id == first_user_id


def test_event_conflict_cursor_invalidation_and_revoked_session(tmp_path):
    client = make_client(f"sqlite:///{tmp_path / 'cursor.db'}")
    with client:
        open_session(client)
        page = client.get("/api/v1/feed?limit=1").json()
        cursor = page["next_cursor"]
        assert cursor
        event = {
            "event_id": "event-1",
            "type": "like",
            "scene_id": "test-scene-a-blue-casual",
        }
        headers = {"Origin": "http://testserver"}
        assert client.post("/api/v1/events", json=event, headers=headers).status_code == 201
        conflict = client.post(
            "/api/v1/events",
            json={**event, "scene_id": "test-scene-b-camel-formal"},
            headers=headers,
        )
        assert conflict.status_code == 409
        assert conflict.json()["code"] == "IDEMPOTENCY_CONFLICT"
        assert client.get(f"/api/v1/feed?limit=1&cursor={cursor}").json()["code"] == "BAD_CURSOR"

        assert client.delete("/api/v1/sessions", headers=headers).status_code == 204
        assert client.get("/api/v1/feed").status_code == 401


def test_unknown_scene_and_invalid_event_type_are_rejected(tmp_path):
    client = make_client(f"sqlite:///{tmp_path / 'invalid-event.db'}")
    with client:
        open_session(client)
        headers = {"Origin": "http://testserver"}
        unknown = client.post(
            "/api/v1/events",
            json={"event_id": "event-1", "type": "like", "scene_id": "missing"},
            headers=headers,
        )
        invalid = client.post(
            "/api/v1/events",
            json={
                "event_id": "event-2",
                "type": "purchase",
                "scene_id": "test-scene-a-blue-casual",
            },
            headers=headers,
        )
        assert unknown.status_code == invalid.status_code == 422
