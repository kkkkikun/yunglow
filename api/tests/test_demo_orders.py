from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

import design.routes
from core.config import get_settings
from core.models import QuoteRecord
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


def login(client):
    response = client.post("/api/v1/sessions", headers=ORIGIN)
    assert response.status_code == 201
    return response.cookies["yunglow_session"]


def quote(client):
    design = client.post("/api/v1/designs", headers=ORIGIN, json=SELECTION)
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


@pytest.mark.parametrize("change", ["expired", "version", "price", "stock", "tampered_quote"])
def test_invalid_quote_rejected_without_partial_writes(app_db, monkeypatch, change):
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
            product = design.routes.find_product("test-cashmere-crewneck")
            if change == "version":
                product["version"] += 1
            elif change == "price":
                product["skus"][0]["base_fen"] += 100
            else:
                product["skus"][0]["stock"] = 0
            monkeypatch.setattr(design.routes, "find_product", lambda _: product)

        response = order(client, quote_id)
        assert response.status_code == 409
        assert response.json()["code"] == ("SOLD_OUT" if change == "stock" else "REQUOTE")
        with app.state.session_factory() as db:
            assert db.scalar(select(func.count()).select_from(OrderRecord)) == 0
            assert db.scalar(select(func.count()).select_from(OrderKey)) == 0


def test_restart_and_price_change_keep_history(app_db, monkeypatch):
    app, url = app_db
    with TestClient(app) as client:
        token = login(client)
        quote_id = quote(client)["quote_id"]
        created = order(client, quote_id)
        assert created.status_code == 201
        previous = created.json()
    product = design.routes.find_product("test-cashmere-crewneck")
    product["version"] += 1
    product["skus"][0]["base_fen"] += 1200
    monkeypatch.setattr(design.routes, "find_product", lambda _: product)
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
