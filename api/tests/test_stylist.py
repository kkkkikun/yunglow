import json
from io import BytesIO
from urllib.error import HTTPError

import pytest
from fastapi.testclient import TestClient

from core.config import Settings
from core.database import Base
from main import create_app
from stylist.model import ModelCallError, get_model_advice

MODEL_SETTINGS = Settings(
    stylist_mode="auto",
    llm_api_base="https://model.example/v1",
    llm_api_key="test-secret",
    llm_model="test-model",
)


def make_client(tmp_path, monkeypatch, settings: Settings | None = None) -> TestClient:
    monkeypatch.setattr(
        "stylist.routes.get_settings",
        lambda: settings or Settings(stylist_mode="rules"),
    )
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


def test_rules_advice_is_saved_and_readable_by_owner(tmp_path, monkeypatch):
    with make_client(tmp_path, monkeypatch) as client:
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
    with make_client(tmp_path, monkeypatch) as client:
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
            lambda db=None: [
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


def test_scene_hotspot_cannot_reference_a_different_sku(tmp_path, monkeypatch):
    with make_client(tmp_path, monkeypatch) as client:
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


def test_invalid_sku_and_craft_are_rejected(tmp_path, monkeypatch):
    with make_client(tmp_path, monkeypatch) as client:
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


def test_advice_is_private_to_creating_user(tmp_path, monkeypatch):
    with make_client(tmp_path, monkeypatch) as client:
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


def test_stylist_requires_an_active_session(tmp_path, monkeypatch):
    monkeypatch.setattr("stylist.routes.get_settings", lambda: Settings(stylist_mode="rules"))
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


def test_model_advice_is_saved_with_model_source(tmp_path, monkeypatch):
    monkeypatch.setattr("stylist.routes.get_settings", lambda: MODEL_SETTINGS)
    monkeypatch.setattr(
        "stylist.routes.get_model_advice",
        lambda *args, **kwargs: {
            "hair": "低马尾",
            "makeup": "自然妆",
            "accessories": "银色耳钉",
            "reason": "与蓝色羊绒衫协调。",
        },
    )
    with make_client(tmp_path, monkeypatch, MODEL_SETTINGS) as client:
        response = client.post(
            "/api/v1/stylist",
            json={"sku_id": "test-crewneck-blue-m"},
            headers={"Origin": "http://testserver"},
        )

    assert response.status_code == 201
    assert response.json()["source"] == "model"
    assert response.json()["fallback"] is None


class FakeResponse:
    def __init__(self, body: bytes):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return None

    def read(self):
        return self.body


def model_envelope(content: str) -> bytes:
    return json.dumps({"choices": [{"message": {"content": content}}]}).encode()


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (TimeoutError(), "timeout"),
        (HTTPError("https://model.example", 401, "unauthorized", {}, BytesIO()), "http_401"),
        (HTTPError("https://model.example", 503, "unavailable", {}, BytesIO()), "http_5xx"),
    ],
)
def test_model_failures_have_specific_fallback_reasons(monkeypatch, error, expected):
    def fail_request(*args, **kwargs):
        raise error

    monkeypatch.setattr("stylist.model.urlopen", fail_request)

    with pytest.raises(ModelCallError, match=expected) as raised:
        get_model_advice(
            MODEL_SETTINGS,
            product={"name": "羊绒衫"},
            sku={"color_name": "测试蓝"},
            craft=None,
            scene=None,
        )

    assert raised.value.reason == expected


@pytest.mark.parametrize(
    ("body", "expected"),
    [
        (b"not-json", "invalid_json"),
        (model_envelope('{"hair":"低马尾"}'), "missing_fields"),
    ],
)
def test_invalid_model_responses_fall_back(monkeypatch, body, expected):
    monkeypatch.setattr("stylist.model.urlopen", lambda *args, **kwargs: FakeResponse(body))

    with pytest.raises(ModelCallError) as raised:
        get_model_advice(
            MODEL_SETTINGS,
            product={},
            sku={},
            craft=None,
            scene=None,
        )

    assert raised.value.reason == expected


def test_rules_mode_skips_model_call():
    with pytest.raises(ModelCallError, match="disabled"):
        get_model_advice(
            Settings(stylist_mode="rules"),
            product={},
            sku={},
            craft=None,
            scene=None,
        )


def test_model_response_extracts_structured_advice(monkeypatch):
    content = json.dumps(
        {"hair": "低马尾", "makeup": "自然妆", "accessories": "耳钉", "reason": "协调。"}
    )
    monkeypatch.setattr(
        "stylist.model.urlopen",
        lambda *args, **kwargs: FakeResponse(model_envelope(content)),
    )

    advice = get_model_advice(
        MODEL_SETTINGS,
        product={"name": "羊绒衫"},
        sku={"color_name": "测试蓝"},
        craft=None,
        scene=None,
    )

    assert advice == {
        "hair": "低马尾",
        "makeup": "自然妆",
        "accessories": "耳钉",
        "reason": "协调。",
    }


def test_model_request_declares_user_agent(monkeypatch):
    # 网关对 urllib 默认 UA 返回 403（error 1010），适配请求须显式带客户端标识。
    captured = {}
    content = json.dumps(
        {"hair": "低马尾", "makeup": "自然妆", "accessories": "耳钉", "reason": "协调。"}
    )

    def capture(request, **kwargs):
        captured["user_agent"] = request.headers.get("User-agent")
        captured["authorization_present"] = bool(request.headers.get("Authorization"))
        return FakeResponse(model_envelope(content))

    monkeypatch.setattr("stylist.model.urlopen", capture)
    get_model_advice(
        MODEL_SETTINGS,
        product={"name": "羊绒衫"},
        sku={"color_name": "测试蓝"},
        craft=None,
        scene=None,
    )

    assert captured["user_agent"] == "YUNGLOW-Stylist/0.1"
    assert captured["authorization_present"] is True
