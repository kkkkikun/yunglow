import json

import pytest
from fastapi.testclient import TestClient

from core.config import Settings
from core.database import Base
from main import create_app
from stylist import outfits
from stylist.model import ModelCallError

PATH = "/api/v1/stylist/outfits"
ORIGIN = {"Origin": "http://testserver"}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(outfits, "get_settings", lambda: Settings(stylist_mode="rules"))
    app = create_app(f"sqlite:///{tmp_path / 'outfits.db'}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    with TestClient(app) as client:
        assert client.post(PATH, json={"description": "通勤"}, headers=ORIGIN).status_code == 401
        assert client.post("/api/v1/sessions", json={}, headers=ORIGIN).status_code == 201
        yield client


def test_outfit_contract(client):
    example = json.loads(
        (outfits.CATALOG.parents[3] / "contracts/examples/outfits.json").read_text()
    )
    response = client.post(PATH, json=example["request"], headers=ORIGIN)
    assert response.status_code == 200
    assert response.json() == example["response"]
    for data in (
        {"description": " "},
        {"description": "a" * 301},
        {"description": "通勤", "limit": 7},
        {"description": "通勤", "sku_id": "fake"},
    ):
        assert client.post(PATH, json=data, headers=ORIGIN).status_code == 422


def test_fallback_and_grounding(client, monkeypatch):
    for invalid in ({"top": "开衫", "sku": "fake"}, {"top_color": "不存在"}, [], {}):
        monkeypatch.setattr(outfits, "request_json", lambda *_args, result=invalid: result)
        result = client.post(
            PATH, json={"description": "女款天蓝色开衫配米白长裙"}, headers=ORIGIN
        ).json()
        assert result["fallback"] == "invalid"
        item = result["items"][0]
        assert item["top"]["color"] == "天蓝"
        assert item["bottom"]["color"] == "米白"
        assert item["bottom"]["category"] == "羊绒裙装"
        assert item["top"]["gender"] == item["bottom"]["gender"] == "女款"


def test_model_and_timeout(client, monkeypatch):
    def model(_, prompt, data):
        assert "description" in prompt and set(data) == {"description", "options"}
        return {"top": "套装", "occasion": "约会", "gender": "女款"}

    monkeypatch.setattr(outfits, "request_json", model)
    result = client.post(
        PATH, json={"description": "见面想显得温柔些", "limit": 2}, headers=ORIGIN
    ).json()
    assert result["source"] == "model" and result["fallback"] is None
    assert len(result["items"]) == 2
    assert all(i["bottom"] is None for i in result["items"])

    def timeout(*args):
        raise ModelCallError("timeout")

    monkeypatch.setattr(outfits, "request_json", timeout)
    result = client.post(PATH, json={"description": "男款周末穿什么"}, headers=ORIGIN).json()
    assert result["source"] == "rules" and result["fallback"] == "timeout"
    assert result["items"][0]["top"]["gender"] == "男款"


def test_empty_and_unavailable(client, monkeypatch):
    assert client.post(PATH, json={"description": "黑色开衫"}, headers=ORIGIN).json()["items"] == []
    monkeypatch.setattr(outfits, "samples", lambda: [])
    assert client.post(PATH, json={"description": "通勤"}, headers=ORIGIN).status_code == 503
