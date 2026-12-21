from copy import deepcopy

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from core.config import get_settings
from main import create_app

ORIGIN = {"Origin": "http://testserver"}


def setup_api(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'merchant.db'}"
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setenv("APP_ENV", "dev")
    monkeypatch.setenv("MERCHANT_DEMO_ACCOUNT", "demo")
    monkeypatch.setenv("MERCHANT_DEMO_PASSWORD", "local-test-password")
    monkeypatch.setenv("MERCHANT_DEMO_ID", "shop-a")
    get_settings.cache_clear()
    command.upgrade(Config("alembic.ini"), "head")
    return create_app(url)


def test_merchant_session_product_version_and_cross_store_order(tmp_path, monkeypatch):
    app = setup_api(tmp_path, monkeypatch)
    with TestClient(app) as client:
        assert client.get("/api/v1/merchant/products").status_code == 401
        assert (
            client.post(
                "/api/v1/merchant/sessions",
                json={"account": "demo", "password": "wrong"},
                headers=ORIGIN,
            ).status_code
            == 401
        )
        logged_in = client.post(
            "/api/v1/merchant/sessions",
            json={"account": "demo", "password": "local-test-password"},
            headers=ORIGIN,
        )
        assert logged_in.status_code == 201
        product = next(
            item
            for item in client.get("/api/v1/merchant/products").json()["items"]
            if item["product_id"] == "test-cashmere-crewneck"
        )
        product_id = product["product_id"]
        version = product["version"]

        updated = client.patch(
            f"/api/v1/merchant/products/{product_id}",
            json={
                "version": version,
                "changes": {
                    "name": "商家更新款名",
                    "skus": [{"sku_id": product["skus"][0]["sku_id"], "base_fen": 12345}],
                },
            },
            headers=ORIGIN,
        )
        assert updated.status_code == 200
        assert updated.json()["version"] == version + 1
        stale = client.patch(
            f"/api/v1/merchant/products/{product_id}",
            json={"version": version, "changes": {"name": "旧版本写入"}},
            headers=ORIGIN,
        )
        assert (stale.status_code, stale.json()["code"]) == (409, "VERSION_CONFLICT")

        # Another merchant cannot read this shop's catalog or order record.
        from merchant.service import issue_session

        with app.state.session_factory.begin() as db:
            other_token = issue_session(db, "shop-b")
        client.cookies.set("yunglow_merchant_session", other_token)
        assert client.get(f"/api/v1/merchant/products/{product_id}").status_code == 404
        assert client.get("/api/v1/merchant/orders/DEMO-missing").status_code == 404


def test_merchant_catalog_seed_survives_restart_and_orders_keep_snapshot(tmp_path, monkeypatch):
    app = setup_api(tmp_path, monkeypatch)
    user_token = None
    merchant_token = None
    previous = None
    with TestClient(app) as client:
        user = client.post("/api/v1/sessions", json={}, headers=ORIGIN)
        assert user.status_code == 201
        user_token = user.cookies["yunglow_session"]
        selection = {"sku_id": "test-crewneck-blue-m"}
        design_response = client.post("/api/v1/designs", json=selection, headers=ORIGIN)
        assert design_response.status_code == 201, design_response.text
        design = design_response.json()
        quote = client.post(
            "/api/v1/quotes", json={"design_id": design["design_id"]}, headers=ORIGIN
        ).json()
        created = client.post(
            "/api/v1/orders",
            json={"quote_id": quote["quote_id"]},
            headers={**ORIGIN, "Idempotency-Key": "merchant-order"},
        )
        assert created.status_code == 201
        previous = created.json()
        stale_design = client.post("/api/v1/designs", json=selection, headers=ORIGIN).json()
        stale_quote = client.post(
            "/api/v1/quotes",
            json={"design_id": stale_design["design_id"]},
            headers=ORIGIN,
        ).json()

        login = client.post(
            "/api/v1/merchant/sessions",
            json={"account": "demo", "password": "local-test-password"},
            headers=ORIGIN,
        )
        assert login.status_code == 201
        merchant_token = login.cookies["yunglow_merchant_session"]
        product = next(
            item
            for item in client.get("/api/v1/merchant/products").json()["items"]
            if item["product_id"] == "test-cashmere-crewneck"
        )
        edit = client.patch(
            f"/api/v1/merchant/products/{product['product_id']}",
            json={
                "version": product["version"],
                "changes": {"skus": [{"sku_id": selection["sku_id"], "base_fen": 23456}]},
            },
            headers=ORIGIN,
        )
        assert edit.status_code == 200
        assert client.get(f"/api/v1/merchant/orders/{previous['order_no']}").json() == previous

        requote = client.post(
            "/api/v1/orders",
            json={"quote_id": stale_quote["quote_id"]},
            headers={**ORIGIN, "Idempotency-Key": "old-price"},
        )
        assert (requote.status_code, requote.json()["code"]) == (409, "REQUOTE")
        published_count = sum(
            1
            for item in client.get("/api/v1/merchant/products").json()["items"]
            if item["status"] == "published"
        )
        assert client.get("/api/v1/merchant/stats").json() == {
            "published_count": published_count,
            "demo_order_count": 1,
            "demo_order_total_fen": previous["snapshot"]["total_fen"],
        }

    app.state.session_factory.kw["bind"].dispose()
    restarted = create_app(f"sqlite:///{tmp_path / 'merchant.db'}")
    with TestClient(restarted) as client:
        client.cookies.set("yunglow_session", user_token)
        client.cookies.set("yunglow_merchant_session", merchant_token, path="/api/v1/merchant")
        assert client.get(f"/api/v1/orders/{previous['order_no']}").json() == previous
        assert client.get(f"/api/v1/merchant/orders/{previous['order_no']}").json() == previous
        updated_product = next(
            item
            for item in client.get("/api/v1/merchant/products").json()["items"]
            if item["product_id"] == "test-cashmere-crewneck"
        )
        assert (
            next(sku for sku in updated_product["skus"] if sku["sku_id"] == selection["sku_id"])[
                "base_fen"
            ]
            == 23456
        )


def test_price_only_patch_keeps_scenes_published_but_swatch_change_retires_linked(
    tmp_path, monkeypatch
):
    # 商家保存会全字段提交；仅改价不应把灵感退回草稿，改色卡只退该 SKU 关联场景。
    app = setup_api(tmp_path, monkeypatch)
    with TestClient(app) as client:
        login = client.post(
            "/api/v1/merchant/sessions",
            json={"account": "demo", "password": "local-test-password"},
            headers=ORIGIN,
        )
        assert login.status_code == 201
        product = next(
            item
            for item in client.get("/api/v1/merchant/products").json()["items"]
            if item["product_id"] == "test-cashmere-crewneck"
        )
        blue, camel = product["skus"][0], product["skus"][1]

        def full_changes(skus):
            return {
                "name": product["name"],
                "fabric": product["fabric"],
                "skus": [
                    {
                        "sku_id": sku["sku_id"],
                        "color_name": sku["color_name"],
                        "swatch_hex": sku["swatch_hex"],
                        "base_fen": sku["base_fen"],
                    }
                    for sku in skus
                ],
                "crafts": [
                    {
                        "craft_id": craft["craft_id"],
                        "extra_fen": craft["extra_fen"],
                        "enabled": craft["enabled"],
                    }
                    for craft in product["crafts"]
                ],
            }

        def scene_statuses():
            items = client.get("/api/v1/merchant/scenes").json()["items"]
            return {item["scene_id"]: item["status"] for item in items}

        assert scene_statuses()["test-scene-a-blue-casual"] == "published"
        repriced = [{**blue, "base_fen": 11000}, camel]
        price_patch = client.patch(
            f"/api/v1/merchant/products/{product['product_id']}",
            json={"version": product["version"], "changes": full_changes(repriced)},
            headers=ORIGIN,
        )
        assert price_patch.status_code == 200
        statuses = scene_statuses()
        assert statuses["test-scene-a-blue-casual"] == "published"
        assert statuses["test-scene-b-camel-formal"] == "published"

        product_v2 = price_patch.json()
        blue_v2, camel_v2 = product_v2["skus"][0], product_v2["skus"][1]
        product = product_v2
        reswatched = [{**blue_v2, "swatch_hex": "#112233"}, camel_v2]
        swatch_patch = client.patch(
            f"/api/v1/merchant/products/{product['product_id']}",
            json={"version": product["version"], "changes": full_changes(reswatched)},
            headers=ORIGIN,
        )
        assert swatch_patch.status_code == 200
        statuses = scene_statuses()
        assert statuses["test-scene-a-blue-casual"] == "draft"
        assert statuses["test-scene-b-camel-formal"] == "published"


def test_scene_review_cannot_bind_another_merchants_product(tmp_path, monkeypatch):
    app = setup_api(tmp_path, monkeypatch)
    with TestClient(app) as client:
        with app.state.session_factory.begin() as db:
            from core.models import MerchantProduct

            original = db.get(MerchantProduct, "test-cashmere-crewneck")
            foreign_data = deepcopy(original.data)
            foreign_data["product_id"] = "shop-b-product"
            foreign_data["name"] = "其他店铺商品"
            foreign_data["skus"] = [
                {**sku, "sku_id": f"shop-b-{sku['sku_id']}", "product_id": "shop-b-product"}
                for sku in foreign_data["skus"]
            ]
            db.add(
                MerchantProduct(
                    product_id="shop-b-product",
                    merchant_id="shop-b",
                    version=foreign_data["version"],
                    data=foreign_data,
                )
            )

        login = client.post(
            "/api/v1/merchant/sessions",
            json={"account": "demo", "password": "local-test-password"},
            headers=ORIGIN,
        )
        assert login.status_code == 201
        scene = next(
            item
            for item in client.get("/api/v1/merchant/scenes").json()["items"]
            if item["scene_id"] == "test-scene-a-blue-casual"
        )
        response = client.put(
            f"/api/v1/merchant/scenes/{scene['scene_id']}/review",
            json={
                "version": scene["version"],
                "hotspots": [{"x": 0.5, "y": 0.48, "sku_id": "shop-b-test-crewneck-blue-m"}],
                "status": "published",
            },
            headers=ORIGIN,
        )

        assert response.status_code == 422
