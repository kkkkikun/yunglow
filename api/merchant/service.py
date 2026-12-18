"""商家目录初始化与安全会话辅助。"""

import hashlib
import hmac
import json
import os
import secrets
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy import select, update
from sqlalchemy.orm import sessionmaker

from catalog.service import SAMPLE_DIR, load_items
from core.config import get_settings
from core.models import MerchantProduct, MerchantScene, MerchantSession
from orders.models import OrderRecord

MERCHANT_COOKIE = "yunglow_merchant_session"


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def check_credentials(account: str, password: str) -> str | None:
    settings = get_settings()
    if not settings.merchant_demo_account or not settings.merchant_demo_password:
        return None
    valid_account = hmac.compare_digest(account, settings.merchant_demo_account)
    valid_password = hmac.compare_digest(password, settings.merchant_demo_password)
    return settings.merchant_demo_id if valid_account and valid_password else None


def issue_session(db, merchant_id: str) -> str:
    settings = get_settings()
    token = secrets.token_urlsafe(32)
    db.add(
        MerchantSession(
            token_hash=hash_token(token),
            merchant_id=merchant_id,
            expires_at=datetime.now(UTC) + timedelta(hours=settings.merchant_session_ttl_hours),
        )
    )
    return token


def active_merchant_id(db, token: str | None) -> str | None:
    if not token:
        return None
    session = db.get(MerchantSession, hash_token(token))
    if session is None or session.revoked_at is not None:
        return None
    expires_at = session.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if expires_at <= datetime.now(UTC):
        return None
    return session.merchant_id


def revoke_session(db, token: str | None) -> None:
    if not token:
        return
    session = db.get(MerchantSession, hash_token(token))
    if session is not None and session.revoked_at is None:
        session.revoked_at = datetime.now(UTC)


def seed_catalog(session_factory: sessionmaker, merchant_id: str | None = None) -> int:
    """空目录库时从当前安全目录初始化一次，返回导入条数。"""
    owner = merchant_id or get_settings().merchant_demo_id
    configured = os.environ.get("YUNGLOW_CATALOG_DIR")
    directory = Path(configured) if configured else SAMPLE_DIR
    try:
        products = load_items(directory / "products.json")
        scenes = load_items(directory / "scenes.json")
    except (OSError, ValueError, json.JSONDecodeError):
        products, scenes = [], []
    with session_factory.begin() as db:
        db.execute(
            update(OrderRecord).where(OrderRecord.merchant_id.is_(None)).values(merchant_id=owner)
        )
        if db.scalar(select(MerchantProduct.product_id).limit(1)) is not None:
            return 0
        for item in products:
            product_id = item.get("product_id")
            if isinstance(product_id, str):
                db.add(
                    MerchantProduct(
                        product_id=product_id,
                        merchant_id=owner,
                        version=int(item.get("version", 1)),
                        data=item,
                    )
                )
        for item in scenes:
            scene_id = item.get("scene_id")
            if isinstance(scene_id, str):
                db.add(
                    MerchantScene(
                        scene_id=scene_id,
                        merchant_id=owner,
                        version=int(item.get("version", 1)),
                        data=item,
                    )
                )
    return len(products) + len(scenes)
