from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from core.config import get_settings
from main import create_app
from merchant.routes import router
from merchant.service import seed_catalog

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
    app = create_app(url)
    app.include_router(router, prefix="/api/v1")
    seed_catalog(app.state.session_factory)
    return app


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
        product = client.get("/api/v1/merchant/products").json()["items"][0]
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
        product = client.get("/api/v1/merchant/products").json()["items"][0]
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
        assert client.get("/api/v1/merchant/stats").json() == {
            "published_count": 1,
            "demo_order_count": 1,
            "demo_order_total_fen": previous["snapshot"]["total_fen"],
        }

    app.state.session_factory.kw["bind"].dispose()
    restarted = create_app(f"sqlite:///{tmp_path / 'merchant.db'}")
    restarted.include_router(router, prefix="/api/v1")
    with TestClient(restarted) as client:
        client.cookies.set("yunglow_session", user_token)
        client.cookies.set("yunglow_merchant_session", merchant_token, path="/api/v1/merchant")
        assert client.get(f"/api/v1/orders/{previous['order_no']}").json() == previous
        assert client.get(f"/api/v1/merchant/orders/{previous['order_no']}").json() == previous
        updated_product = client.get("/api/v1/merchant/products").json()["items"][0]
        assert updated_product["skus"][0]["base_fen"] == 23456
