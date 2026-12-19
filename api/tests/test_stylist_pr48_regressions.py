"""PR #48 四个已知缺陷的专项回归测试（覆盖旧版 /stylist/outfits 与新版 /stylist/recommend）。"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from core.config import Settings
from core.database import Base
from main import create_app
from stylist import outfits
from stylist.catalog_index import build_index_from_raw

ORIGIN = {"Origin": "http://testserver"}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(outfits, "get_settings", lambda: Settings(stylist_mode="rules"))
    monkeypatch.setattr("stylist.agent_routes.get_settings", lambda: Settings(stylist_mode="rules"))
    app = create_app(f"sqlite:///{tmp_path / 'pr48.db'}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    with TestClient(app) as tc:
        assert tc.post("/api/v1/sessions", json={}, headers=ORIGIN).status_code == 201
        yield tc


def test_pr48_issue1_negation_excludes_skirt(client):
    """问题一回归：'女款开衫不要裙子，配长裤' 不得推荐裙装。"""
    query = "女款开衫不要裙子，配长裤"

    legacy = client.post("/api/v1/stylist/outfits", json={"description": query}, headers=ORIGIN)
    assert legacy.status_code == 200
    body = legacy.json()
    assert body["filters"]["gender"] == "女款"
    assert body["filters"]["top"] == "开衫"
    assert body["filters"]["bottom"] == "裤装"
    assert len(body["items"]) >= 1
    for item in body["items"]:
        assert item["top"]["gender"] == "女款"
        assert item["top"]["category"] == "羊绒开衫"
        assert item["bottom"] is not None
        assert item["bottom"]["category"] == "羊绒裤装"

    modern = client.post("/api/v1/stylist/recommend", json={"message": query}, headers=ORIGIN)
    assert modern.status_code == 200
    mbody = modern.json()
    assert "裙装" in mbody["intent"]["exclude_categories"]
    assert len(mbody["outfits"]) >= 1
    for outfit in mbody["outfits"]:
        assert all(i["category"] != "羊绒裙装" for i in outfit["items"])
        assert any(i["category"] == "羊绒裤装" for i in outfit["items"])


def test_pr48_issue2_top_bottom_color_binding_reversed_order(client):
    """问题二回归：'米白色直筒裤搭配天蓝色开衫' 不得反绑为米白开衫+天蓝裤装。"""
    query = "米白色直筒裤搭配天蓝色开衫"

    legacy = client.post("/api/v1/stylist/outfits", json={"description": query}, headers=ORIGIN)
    assert legacy.status_code == 200
    body = legacy.json()
    assert body["filters"]["top"] == "开衫"
    assert body["filters"]["bottom"] == "裤装"
    assert body["filters"]["top_color"] == "天蓝"
    assert body["filters"]["bottom_color"] == "米白"
    assert len(body["items"]) >= 1
    for item in body["items"]:
        assert item["top"]["category"] == "羊绒开衫"
        assert item["top"]["color"] == "天蓝"
        assert item["bottom"]["category"] == "羊绒裤装"
        assert item["bottom"]["color"] == "米白"

    modern = client.post("/api/v1/stylist/recommend", json={"message": query}, headers=ORIGIN)
    assert modern.status_code == 200
    mbody = modern.json()
    assert mbody["intent"]["top_color"] == "天蓝"
    assert mbody["intent"]["bottom_color"] == "米白"
    assert len(mbody["outfits"]) >= 1
    for outfit in mbody["outfits"]:
        top_item = next(i for i in outfit["items"] if i["slot"] == "top")
        bot_item = next(i for i in outfit["items"] if i["slot"] == "bottom")
        assert top_item["color"] == "天蓝"
        assert top_item["category"] == "羊绒开衫"
        assert bot_item["color"] == "米白"
        assert bot_item["category"] == "羊绒裤装"


def test_pr48_issue3_model_output_not_overwritten_by_rules(client, monkeypatch):
    """问题三回归：模型正确理解需求后，不得被局部规则结果覆盖。"""

    def smart_model(_, _prompt, _data):
        # 故意返回与浅层规则不同的更精确理解（如将“浅灰蓝”理解成雾蓝、外套配裤装）
        return {
            "gender": "女款",
            "top": "外套",
            "bottom": "裤装",
            "top_color": "雾蓝",
            "bottom_color": "米白",
            "occasion": "通勤",
        }

    monkeypatch.setattr(outfits, "request_json", smart_model)
    # 故意在描述里混入规则可能猜成“开衫+天蓝”的字眼
    resp = client.post(
        "/api/v1/stylist/outfits",
        json={
            "description": ("女款上班想穿得偏浅蓝调一点，不要太随意，外搭一件开衫风外套配米白裤子")
        },
        headers=ORIGIN,
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["source"] == "model"
    assert body["fallback"] is None
    # 关键断言：保留模型返回的 外套 + 雾蓝，而非被规则里的 开衫 + 天蓝 覆盖
    assert body["filters"]["top"] == "外套"
    assert body["filters"]["top_color"] == "雾蓝"
    assert body["filters"]["bottom_color"] == "米白"


def test_pr48_issue3_model_violating_explicit_negation_is_rejected(client, monkeypatch):
    """硬约束守卫：若模型违反显式否定（用户不要裙子但模型填了裙装），必须拦截回退。"""

    def bad_model(_, _prompt, _data):
        return {
            "gender": "女款",
            "top": "开衫",
            "bottom": "裙装",
            "top_color": "燕麦",
            "bottom_color": "米白",
            "occasion": "通勤",
        }

    monkeypatch.setattr(outfits, "request_json", bad_model)
    resp = client.post(
        "/api/v1/stylist/outfits",
        json={"description": "女款燕麦开衫不要裙子，配裤子"},
        headers=ORIGIN,
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["source"] == "rules"
    assert body["fallback"] == "invalid"
    assert body["filters"]["bottom"] == "裤装"
    assert all(i["bottom"]["category"] == "羊绒裤装" for i in body["items"])


def test_pr48_issue4_corrupted_catalog_entries_never_500(client, monkeypatch):
    """问题四回归：目录存在残缺项时不触发 500，安全跳过或返回 503。"""
    valid_top = {
        "id": "W02-A-C03-S",
        "gender": "女款",
        "categoryId": 2,
        "category": "羊绒开衫",
        "design": "A",
        "colorCode": "C03",
        "color": "燕麦",
        "colorHex": "#D9C6A5",
        "preview": "/garments/preview/W02-A-C03-S.webp",
        "vtonImage": "/garments/vton/W02-A-C03-S.jpg",
        "mask": "/garments/masks/W02-A-C03-S.png",
        "displayable": True,
        "randomizable": True,
        "tryOnReady": True,
    }
    valid_bottom = {
        "id": "W06-A-C02-S",
        "gender": "女款",
        "categoryId": 6,
        "category": "羊绒裤装",
        "design": "A",
        "colorCode": "C02",
        "color": "米白",
        "colorHex": "#EFE6D8",
        "preview": "/garments/preview/W06-A-C02-S.webp",
        "vtonImage": "/garments/vton/W06-A-C02-S.jpg",
        "mask": "/garments/masks/W06-A-C02-S.png",
        "displayable": True,
        "randomizable": True,
        "tryOnReady": True,
    }
    broken_rows = [
        # 缺 gender、category、color、preview
        {"id": "BAD-1", "displayable": True, "tryOnReady": True},
        {"id": "BAD-2", "gender": None, "category": 123, "displayable": True, "tryOnReady": True},
        "not-a-dict",
        valid_top,
        valid_bottom,
    ]
    index = build_index_from_raw(broken_rows)
    assert index.skipped_invalid == 3
    assert len(index.usable_records) == 2

    # 通过 API 路径验证混合坏数据时正常返回 200
    monkeypatch.setattr(outfits, "samples", lambda: broken_rows)
    ok_resp = client.post(
        "/api/v1/stylist/outfits", json={"description": "女款燕麦开衫配米白裤子"}, headers=ORIGIN
    )
    assert ok_resp.status_code == 200
    assert ok_resp.json()["items"][0]["top"]["sample_id"] == "W02-A-C03-S"

    # 当全部条目都缺失字段时返回 503 CATALOG_UNAVAILABLE（绝不 500）
    monkeypatch.setattr(outfits, "samples", lambda: [{"id": "ONLY-BROKEN", "displayable": True}])
    err_resp = client.post("/api/v1/stylist/outfits", json={"description": "通勤"}, headers=ORIGIN)
    assert err_resp.status_code == 503
    assert err_resp.json()["code"] == "CATALOG_UNAVAILABLE"
