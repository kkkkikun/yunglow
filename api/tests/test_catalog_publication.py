import json
from copy import deepcopy

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from catalog.routes import find_product, find_sku
from catalog.service import SAMPLE_DIR, build_catalog, load_catalog, load_items
from core.config import get_settings
from core.models import MerchantProduct
from main import create_app

HEADERS = {"Origin": "http://testserver"}


@pytest.fixture
def source_rows():
    product = load_items(SAMPLE_DIR / "products.json")[0]
    scene = load_items(SAMPLE_DIR / "scenes.json")[0]
    product.update(is_test_data=False, rights_ref="synthetic-product-evidence")
    scene.update(
        is_test_data=False,
        rights_ref="synthetic-scene-evidence",
        reviewer_id="synthetic-reviewer",
        reviewed_at="2026-12-17T00:00:00Z",
    )
    return product, scene


@pytest.mark.parametrize(
    "changes",
    [
        {"authorized": False},
        {"authorized": "true"},
        {"status": "draft"},
        {"status": "rejected"},
        {"rights_ref": None},
        {"rights_ref": " "},
        {"is_test_data": True},
    ],
)
def test_unpublishable_products_and_dependent_scenes_are_hidden(source_rows, changes):
    product, scene = source_rows
    product.update(changes)
    catalog = build_catalog([product], [scene])
    assert catalog.products == {}
    assert catalog.sku_index == {}
    assert catalog.scenes == {}


@pytest.mark.parametrize(
    "changes",
    [
        {"status": "draft"},
        {"status": "rejected"},
        {"status": "unknown"},
        {"rights_ref": None},
        {"reviewer_id": None},
        {"reviewed_at": None},
        {"reviewed_at": "2026-12-17T00:00:00"},
        {"is_test_data": True},
        {"hotspots": []},
        {"hotspots": [{"x": 0.5, "y": 0.5, "sku_id": "missing"}]},
        {"hotspots": [{"x": -0.1, "y": 0.5, "sku_id": "test-crewneck-blue-m"}]},
        {"hotspots": [{"x": 0.5, "y": 1.1, "sku_id": "test-crewneck-blue-m"}]},
        {"hotspots": [{"x": float("nan"), "y": 0.5, "sku_id": "test-crewneck-blue-m"}]},
        {
            "hotspots": [
                {"x": 0.2, "y": 0.5, "sku_id": "test-crewneck-blue-m"},
                {"x": 0.8, "y": 0.5, "sku_id": "test-crewneck-blue-m"},
            ]
        },
        {
            "hotspots": [
                {"x": 0.2, "y": 0.5, "sku_id": "test-crewneck-blue-m"},
                {"x": 0.2, "y": 0.5, "sku_id": "test-crewneck-camel-m"},
            ]
        },
    ],
)
def test_publication_rejects_invalid_or_duplicate_hotspots_and_scenes(source_rows, changes):
    product, scene = source_rows
    scene.update(changes)
    catalog = build_catalog([product], [scene])
    assert catalog.find_sku("test-crewneck-blue-m")
    assert catalog.scenes == {}


def test_ambiguous_sku_does_not_resolve(source_rows):
    product, scene = source_rows
    duplicate = deepcopy(product)
    duplicate["product_id"] = "duplicate"
    for sku in duplicate["skus"]:
        sku["product_id"] = "duplicate"
    catalog = build_catalog([product, duplicate], [scene])
    assert catalog.products == {}
    assert catalog.find_sku("test-crewneck-blue-m") is None
    assert catalog.scenes == {}


def write_catalog(path, products, scenes):
    for name, rows in (("products", products), ("scenes", scenes)):
        (path / f"{name}.json").write_text(json.dumps({"items": rows}), encoding="utf-8")


def test_catalog_feed_and_product_visibility_survive_app_restart(
    tmp_path, monkeypatch, source_rows
):
    product, scene = source_rows
    second = deepcopy(product)
    second["product_id"] = "synthetic-second"
    for sku in second["skus"]:
        sku["sku_id"] += "-second"
        sku["product_id"] = second["product_id"]
    hidden = deepcopy(second)
    hidden.update(product_id="hidden-product", status="draft")
    for sku in hidden["skus"]:
        sku["sku_id"] += "-hidden"
        sku["product_id"] = hidden["product_id"]
    hidden_scene = {**scene, "scene_id": "hidden-scene", "status": "draft"}
    malformed_scene = {
        **scene,
        "scene_id": "malformed",
        "hotspots": [{**scene["hotspots"][0], "y": 5}],
    }
    scene["hotspots"][0].update(sku={"base_fen": 1}, base_fen=1)
    write_catalog(tmp_path, [second, hidden, product], [scene, hidden_scene, malformed_scene])
    monkeypatch.setenv("YUNGLOW_CATALOG_DIR", str(tmp_path))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'publication.db'}")
    monkeypatch.setenv("APP_ENV", "dev")
    get_settings.cache_clear()
    try:
        command.upgrade(Config("alembic.ini"), "head")
        with TestClient(create_app()) as client:
            session = client.post("/api/v1/sessions", json={}, headers=HEADERS)
            assert session.status_code == 201
            token = session.cookies["yunglow_session"]
            first = client.get("/api/v1/products?limit=1").json()
            assert first["next_cursor"] == second["product_id"]
            assert first["items"][0]["product_id"] == second["product_id"]
            second_page = client.get(
                "/api/v1/products", params={"limit": 1, "cursor": first["next_cursor"]}
            ).json()
            visible = second_page["items"][0]
            assert second_page["next_cursor"] is None
            assert visible == client.get(f"/api/v1/products/{product['product_id']}").json()
            assert visible == find_product(product["product_id"])
            assert "rights_ref" not in visible
            assert client.get("/api/v1/products/hidden-product").status_code == 404
            assert client.get("/api/v1/products?cursor=hidden-product").status_code == 400
            assert client.get("/api/v1/products?limit=51").status_code == 422
            picked = find_sku(scene["hotspots"][0]["sku_id"])
            assert picked == (visible, visible["skus"][0])
            assert find_sku(hidden["skus"][0]["sku_id"]) is None

            feed = client.get("/api/v1/feed").json()
            assert [item["scene_id"] for item in feed["items"]] == [scene["scene_id"]]
            public = feed["items"][0]
            assert public["status"] == "published"
            assert not {"rights_ref", "reviewer_id", "reviewed_at"}.intersection(public)
            hotspot = public["hotspots"][0]
            assert "base_fen" not in hotspot
            assert hotspot["sku"]["base_fen"] == picked[1]["base_fen"]
            rejected = client.post(
                "/api/v1/events",
                json={"event_id": "attempt", "type": "like", "scene_id": "hidden-scene"},
                headers=HEADERS,
            )
            assert rejected.status_code == 422
        with TestClient(create_app(), cookies={"yunglow_session": token}) as restarted:
            assert restarted.get("/api/v1/feed").json() == feed
            product["authorized"] = False
            with restarted.app.state.session_factory.begin() as db:
                persisted = db.get(MerchantProduct, product["product_id"])
                assert persisted is not None
                persisted.data = {**persisted.data, "authorized": False}
            with restarted.app.state.session_factory() as db:
                assert db.get(MerchantProduct, product["product_id"]).data["authorized"] is False
            products_after_withdrawal = restarted.get("/api/v1/products").json()
            assert [item["product_id"] for item in products_after_withdrawal["items"]] == [
                "synthetic-second"
            ]
            assert products_after_withdrawal["next_cursor"] is None
            assert restarted.get("/api/v1/feed").json() == {"items": [], "next_cursor": None}
    finally:
        get_settings.cache_clear()


def test_sample_data_is_explicit_and_cannot_fall_back_in_production(tmp_path, monkeypatch):
    monkeypatch.delenv("YUNGLOW_CATALOG_DIR", raising=False)
    monkeypatch.setenv("APP_ENV", "dev")
    get_settings.cache_clear()
    try:
        local = load_catalog()
        assert len(local.products) == 83 and len(local.scenes) == 6
        assert {
            product_id for product_id in local.products if product_id.startswith("demo-")
        } >= {
            "demo-knit-lavender",
            "demo-top-charcoal",
            "demo-top-light-blue",
            "demo-jacket-plaid",
            "demo-top-stripe",
            "demo-knit-navy",
        }
        assert sum(product_id.startswith("demo-") for product_id in local.products) == 82
        gallery_products = {
            product_id for product_id in local.products if product_id.startswith("demo-gallery-")
        }
        assert len(gallery_products) == 76
        gallery_skus = [
            sku
            for product_id in gallery_products
            for sku in local.products[product_id]["skus"]
        ]
        assert len({sku["photo_url"] for sku in gallery_skus}) == 76
        assert all(
            value["is_test_data"] for value in [*local.products.values(), *local.scenes.values()]
        )
        monkeypatch.setenv("YUNGLOW_CATALOG_DIR", str(tmp_path))
        assert not load_catalog().products
        monkeypatch.delenv("YUNGLOW_CATALOG_DIR")
        monkeypatch.setenv("APP_ENV", "production")
        get_settings.cache_clear()
        assert not load_catalog().products and not load_catalog().scenes
    finally:
        get_settings.cache_clear()
