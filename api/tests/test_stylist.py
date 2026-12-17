from fastapi.testclient import TestClient

from core.database import Base
from main import create_app


def make_client(tmp_path) -> TestClient:
    app = create_app(f"sqlite:///{tmp_path / 'stylist.db'}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    client = TestClient(app)
    response = client.post(
        "/api/v1/sessions",
        json={},
        headers={"Origin": "http://testserver"},
    )
    assert response.status_code == 201
    return client


def test_rules_advice_is_saved_and_readable_by_owner(tmp_path):
    with make_client(tmp_path) as client:
        response = client.post(
            "/api/v1/stylist",
            json={
                "sku_id": "test-crewneck-blue-m",
                "craft_id": "test-leaf-embroidery",
            },
            headers={"Origin": "http://testserver"},
        )

        assert response.status_code == 201
        advice = response.json()
        assert advice["selection"] == {
            "sku_id": "test-crewneck-blue-m",
            "craft_id": "test-leaf-embroidery",
            "scene_id": None,
        }
        assert advice["hair"]
        assert advice["makeup"]
        assert advice["accessories"]
        assert "测试蓝" in advice["reason"]
        assert advice["source"] == "rules"
        assert advice["fallback"] == "disabled"
        assert advice["created_at"].endswith("Z")
        assert client.get(f"/api/v1/stylist/{advice['advice_id']}").json() == advice


def test_published_scene_must_match_selected_sku(tmp_path, monkeypatch):
    with make_client(tmp_path) as client:
        valid = client.post(
            "/api/v1/stylist",
            json={
                "sku_id": "test-crewneck-blue-m",
                "scene_id": "test-scene-a-blue-casual",
            },
            headers={"Origin": "http://testserver"},
        )
        assert valid.status_code == 201
        assert "休闲" in valid.json()["reason"]

        monkeypatch.setattr(
            "stylist.routes.load_scenes",
            lambda: [
                {
                    "scene_id": "test-scene-a-blue-casual",
                    "status": "draft",
                    "tags": ["蓝色", "休闲"],
                    "hotspots": [{"sku_id": "test-crewneck-blue-m"}],
                }
            ],
        )
        unpublished = client.post(
            "/api/v1/stylist",
            json={
                "sku_id": "test-crewneck-blue-m",
                "scene_id": "test-scene-a-blue-casual",
            },
            headers={"Origin": "http://testserver"},
        )
        assert unpublished.status_code == 422
        assert unpublished.json()["code"] == "INVALID_INPUT"


def test_scene_hotspot_cannot_reference_a_different_sku(tmp_path):
    with make_client(tmp_path) as client:
        response = client.post(
            "/api/v1/stylist",
            json={
                "sku_id": "test-crewneck-camel-m",
                "scene_id": "test-scene-a-blue-casual",
            },
            headers={"Origin": "http://testserver"},
        )

        assert response.status_code == 422
        assert response.json()["code"] == "INVALID_INPUT"


def test_invalid_sku_and_craft_are_rejected(tmp_path):
    with make_client(tmp_path) as client:
        headers = {"Origin": "http://testserver"}
        unknown_sku = client.post(
            "/api/v1/stylist", json={"sku_id": "missing-sku"}, headers=headers
        )
        invalid_craft = client.post(
            "/api/v1/stylist",
            json={"sku_id": "test-crewneck-blue-m", "craft_id": "wrong-craft"},
            headers=headers,
        )

        assert unknown_sku.status_code == 422
        assert invalid_craft.status_code == 422


def test_advice_is_private_to_creating_user(tmp_path):
    with make_client(tmp_path) as client:
        created = client.post(
            "/api/v1/stylist",
            json={"sku_id": "test-crewneck-blue-m"},
            headers={"Origin": "http://testserver"},
        )
        advice_id = created.json()["advice_id"]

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
        response = client.get(f"/api/v1/stylist/{advice_id}")

        assert response.status_code == 404
        assert response.json()["code"] == "NOT_FOUND"


def test_stylist_requires_an_active_session(tmp_path):
    app = create_app(f"sqlite:///{tmp_path / 'anonymous.db'}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    with TestClient(app) as client:
        response = client.post(
            "/api/v1/stylist",
            json={"sku_id": "test-crewneck-blue-m"},
            headers={"Origin": "http://testserver"},
        )

    assert response.status_code == 401
    assert response.json()["code"] == "LOGIN_REQUIRED"
