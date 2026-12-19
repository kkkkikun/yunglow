import hashlib
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from core.models import SessionRevocation, UserSession

COOKIE_NAME = "yunglow_session"


def digest_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_or_reuse_session(
    db: Session, token: str | None, ttl_hours: int
) -> tuple[str, str, bool]:
    now = datetime.now(UTC)
    if token:
        token_hash = digest_token(token)
        row = db.scalar(
            select(UserSession)
            .where(UserSession.token_hash == token_hash, UserSession.expires_at > now)
            .where(
                ~select(SessionRevocation.token_hash)
                .where(SessionRevocation.token_hash == token_hash)
                .exists()
            )
        )
        if row:
            return token, row.user_id, False

    token = secrets.token_urlsafe(32)
    user_id = f"u_{secrets.token_urlsafe(12)}"
    db.add(
        UserSession(
            token_hash=digest_token(token),
            user_id=user_id,
            expires_at=now + timedelta(hours=ttl_hours),
        )
    )
    db.commit()
    return token, user_id, True


def active_user_id(db: Session, token: str | None) -> str | None:
    if not token:
        return None
    token_hash = digest_token(token)
    row = db.get(UserSession, token_hash)
    if row is None or db.get(SessionRevocation, token_hash) is not None:
        return None
    expires_at = row.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if expires_at <= datetime.now(UTC):
        return None
    return row.user_id


def revoke_session(db: Session, token: str | None) -> None:
    if not token:
        return
    token_hash = digest_token(token)
    if db.get(UserSession, token_hash):
        db.execute(
            insert(SessionRevocation)
            .values(token_hash=token_hash)
            .on_conflict_do_nothing(index_elements=["token_hash"])
        )
        db.commit()
