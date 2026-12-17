import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

from catalog.service import SAMPLE_DIR, load_items
from core.config import get_settings
from core.models import MerchantProduct, QuoteRecord
from main import create_app
from orders.models import OrderKey, OrderRecord

ORIGIN = {"Origin": "http://testserver"}
SELECTION = {"sku_id": "test-crewneck-blue-m", "craft_id": "test-leaf-embroidery"}


@pytest.fixture
def app_db(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'orders.db'}"
    monkeypatch.setenv("DATABASE_URL", url)
    get_settings.cache_clear()
    try:
        command.upgrade(Config("alembic.ini"), "head")
        yield create_app(url), url
    finally:
        get_settings.cache_clear()


@pytest.fixture
def catalog(tmp_path, monkeypatch):
    # 用隔离的合成数据走正式目录读取路径，避免模拟选款或报价逻辑。
    product = load_items(SAMPLE_DIR / "products.json")[0]
    product.update(is_test_data=False, rights_ref="synthetic-product-evidence")
    monkeypatch.setenv("YUNGLOW_CATALOG_DIR", str(tmp_path))
    (tmp_path / "scenes.json").write_text('{"items":[]}', encoding="utf-8")

    def save():
        (tmp_path / "products.json").write_text(json.dumps({"items": [product]}), encoding="utf-8")

    save()
    return product, save


def login(client):
    response = client.post("/api/v1/sessions", headers=ORIGIN)
    assert response.status_code == 201
    return response.cookies["yunglow_session"]


def quote(client, selection=SELECTION):
    design = client.post("/api/v1/designs", headers=ORIGIN, json=selection)
    assert design.status_code == 201
    response = client.post(
        "/api/v1/quotes", headers=ORIGIN, json={"design_id": design.json()["design_id"]}
    )
    assert response.status_code == 201
    return response.json()


def order(client, quote_id, key="k"):
    return client.post(
        "/api/v1/orders", json={"quote_id": quote_id}, headers={**ORIGIN, "Idempotency-Key": key}
    )


def persist_catalog_product(app, product):
    with app.state.session_factory.begin() as db:
        record = db.get(MerchantProduct, product["product_id"])
        assert record is not None
        record.data = json.loads(json.dumps(product))
        record.version = product["version"]


def test_configured_sku_drives_design_quote_and_order(app_db, catalog):
    app, _ = app_db
    product, save = catalog
    product.update(product_id="synthetic-pullover", version=7)
    for index, sku in enumerate(product["skus"]):
        sku["product_id"] = product["product_id"]
        sku["sku_id"] = f"synthetic-sku-{index}"
    selected = product["skus"][1]
    selected["base_fen"] = 12300
    craft = product["crafts"][0]
    craft["extra_fen"] = 600
    save()

    with TestClient(app) as client:
        login(client)
        visible = client.get("/api/v1/products").json()["items"][0]
        assert visible["product_id"] == product["product_id"]
        selection = {"sku_id": visible["skus"][1]["sku_id"], "craft_id": craft["craft_id"]}
        quoted = quote(client, selection)
        assert quoted["product_version"] == 7
        assert (quoted["base_fen"], quoted["extra_fen"], quoted["total_fen"]) == (12300, 600, 12900)
        created = order(client, quoted["quote_id"])
        assert created.status_code == 201
        snapshot = created.json()["snapshot"]
        assert snapshot["product_id"] == product["product_id"]
        assert snapshot["sku_id"] == selected["sku_id"]
        assert snapshot["craft_id"] == craft["craft_id"]
        assert snapshot["product_version"] == 7
        assert snapshot["total_fen"] == 12900


@pytest.mark.parametrize("text", ["暖绒", "YG2026"])
def test_custom_embroidery_is_validated_priced_and_snapshotted(app_db, text):
    app, _ = app_db
    selection = {
        **SELECTION,
        "embroidery_text": text,
        "embroidery_position": "left_chest",
        "embroidery_color": "warm_gold",
    }
    with TestClient(app) as client:
        login(client)
        quoted = quote(client, selection)
        assert quoted["extra_fen"] == 1300
        created = order(client, quoted["quote_id"]).json()
        assert created["snapshot"]["embroidery_text"] == text
        assert created["snapshot"]["embroidery_position"] == "left_chest"
        assert created["snapshot"]["embroidery_color"] == "warm_gold"


@pytest.mark.parametrize(
    "extra",
    [
        {"embroidery_text": "too-long-文字"},
        {
            "embroidery_text": "<script>",
            "embroidery_position": "left_chest",
            "embroidery_color": "warm_gold",
        },
        {
            "embroidery_text": "暖绒",
            "embroidery_position": "center",
            "embroidery_color": "warm_gold",
        },
        {"embroidery_text": "暖绒", "embroidery_position": "left_chest"},
    ],
)
def test_invalid_embroidery_fields_return_422(app_db, extra):
    app, _ = app_db
    with TestClient(app) as client:
        login(client)
        response = client.post(
            "/api/v1/designs",
            headers=ORIGIN,
            json={**SELECTION, **extra},
        )
    assert response.status_code == 422


def test_create_replay_alias_conflict_and_pagination(app_db):
    app, _ = app_db
    with TestClient(app) as client:
        login(client)
        first, second = quote(client), quote(client)
        created = order(client, first["quote_id"])
        assert created.status_code == 201
        result = created.json()
        assert result["is_demo"] is True
        assert result["status"] == "demo_created"
        assert result["snapshot"]["total_fen"] == first["total_fen"]
        assert result["snapshot"]["craft_id"] == SELECTION["craft_id"]
        for key in ("k", "alias"):
            replay = order(client, first["quote_id"], key)
            assert replay.status_code == 200
            assert replay.json() == result
            conflict = order(client, second["quote_id"], key)
            assert (conflict.status_code, conflict.json()["code"]) == (409, "IDEMPOTENCY_CONFLICT")
        other = order(client, second["quote_id"], "k2")
        assert other.status_code == 201
        page = client.get("/api/v1/orders?limit=1").json()
        assert page["items"] == [other.json()]
        assert page["next_cursor"] == other.json()["order_no"]
        next_page = client.get("/api/v1/orders", params={"cursor": page["next_cursor"]}).json()
        assert next_page == {"items": [result], "next_cursor": None}


def test_owner_boundary_and_request_validation(app_db):
    app, _ = app_db
    with TestClient(app) as owner, TestClient(app) as other:
        login(owner)
        quoted = quote(owner)["quote_id"]
        result = order(owner, quoted).json()
        login(other)
        assert order(other, quoted).status_code == 404
        assert other.get(f"/api/v1/orders/{result['order_no']}").status_code == 404
        assert other.get("/api/v1/orders").json()["items"] == []
        assert other.get("/api/v1/orders", params={"cursor": result["order_no"]}).status_code == 400
        assert order(other, quote(other)["quote_id"]).status_code == 201
        assert (
            owner.post("/api/v1/orders", headers=ORIGIN, json={"quote_id": quoted}).status_code
            == 422
        )
        assert order(owner, quoted, " ").status_code == 422
        response = owner.post(
            "/api/v1/orders",
            headers={**ORIGIN, "Idempotency-Key": "tampered"},
            json={"quote_id": quoted, "total_fen": 1, "snapshot": {}},
        )
        assert response.status_code == 422


@pytest.mark.parametrize(
    "change",
    ["expired", "version", "price", "stock", "withdrawn", "disabled_craft", "tampered_quote"],
)
def test_invalid_quote_rejected_without_partial_writes(app_db, catalog, change):
    app, _ = app_db
    with TestClient(app) as client:
        login(client)
        quote_id = quote(client)["quote_id"]
        if change in {"expired", "tampered_quote"}:
            with app.state.session_factory.begin() as db:
                record = db.get(QuoteRecord, quote_id)
                if change == "expired":
                    record.expires_at = datetime.now(UTC) - timedelta(seconds=1)
                else:
                    record.total_fen += 1
        else:
            product, save = catalog
            if change == "version":
                product["version"] += 1
            elif change == "price":
                product["skus"][0]["base_fen"] += 100
            elif change == "withdrawn":
                product["authorized"] = False
            elif change == "disabled_craft":
                product["crafts"][0]["enabled"] = False
            else:
                product["skus"][0]["stock"] = 0
            save()
            persist_catalog_product(app, product)

        response = order(client, quote_id)
        assert response.status_code == 409
        assert response.json()["code"] == ("SOLD_OUT" if change == "stock" else "REQUOTE")
        with app.state.session_factory() as db:
            assert db.scalar(select(func.count()).select_from(OrderRecord)) == 0
            assert db.scalar(select(func.count()).select_from(OrderKey)) == 0


def test_restart_and_price_change_keep_history(app_db, catalog):
    app, url = app_db
    with TestClient(app) as client:
        token = login(client)
        quote_id = quote(client)["quote_id"]
        created = order(client, quote_id)
        assert created.status_code == 201
        previous = created.json()
    product, save = catalog
    product["version"] += 1
    product["skus"][0]["base_fen"] += 1200
    save()
    persist_catalog_product(app, product)
    app.state.session_factory.kw["bind"].dispose()
    with TestClient(create_app(url)) as restarted:
        restarted.cookies.set("yunglow_session", token)
        assert restarted.get(f"/api/v1/orders/{previous['order_no']}").json() == previous
        replay = order(restarted, quote_id, "after-restart")
        assert replay.status_code == 200
        assert replay.json() == previous


def test_rollback_when_binding_write_fails(app_db):
    app, _ = app_db

    def fail_binding(session, _, __):
        if any(isinstance(obj, OrderKey) for obj in session.new):
            raise RuntimeError("test-only failure after order flush")

    with TestClient(app, raise_server_exceptions=False) as client:
        login(client)
        quote_id = quote(client)["quote_id"]
        event.listen(Session, "before_flush", fail_binding)
        try:
            assert order(client, quote_id).status_code == 500
        finally:
            event.remove(Session, "before_flush", fail_binding)
        with app.state.session_factory() as db:
            assert db.scalar(select(func.count()).select_from(OrderRecord)) == 0
            assert db.scalar(select(func.count()).select_from(OrderKey)) == 0
        assert order(client, quote_id).status_code == 201


def test_concurrent_requests_create_one_order(app_db):
    app, _ = app_db
    with TestClient(app) as client:
        token = login(client)
        quote_id = quote(client)["quote_id"]

    def submit(key):
        with TestClient(app) as client:
            client.cookies.set("yunglow_session", token)
            response = order(client, quote_id, key)
            return response.status_code, response.json()["order_no"]

    with ThreadPoolExecutor(max_workers=4) as workers:
        outcomes = list(workers.map(submit, ["a", "a", "b", "c"]))
    assert sorted(status for status, _ in outcomes) == [200, 200, 200, 201]
    assert len({number for _, number in outcomes}) == 1
    with app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(OrderRecord)) == 1
        assert db.scalar(select(func.count()).select_from(OrderKey)) == 3
