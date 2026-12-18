from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from catalog.routes import require_user
from catalog.service import load_catalog
from core.models import (
    AdviceRecord,
    DesignRecord,
    FavoriteRecord,
    FeedEvent,
    UserPreferenceRecord,
)
from discovery.routes import load_scenes

router = APIRouter(tags=["profile"])

FavoriteKind = Literal["scene", "product", "design", "advice"]


class PreferencesInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    colors: list[str] = Field(default_factory=list, max_length=20)
    styles: list[str] = Field(default_factory=list, max_length=20)
    occasions: list[str] = Field(default_factory=list, max_length=20)
    budget_max_fen: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def normalize_tags(self):
        for name in ("colors", "styles", "occasions"):
            cleaned: list[str] = []
            for value in getattr(self, name):
                text = value.strip()
                if not text:
                    continue
                if len(text) > 32:
                    raise ValueError("偏好标签过长")
                if text not in cleaned:
                    cleaned.append(text)
            setattr(self, name, cleaned)
        return self


def utc_iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def not_found() -> HTTPException:
    return HTTPException(status_code=404, detail="NOT_FOUND")


def preferences_of(row: UserPreferenceRecord | None) -> dict:
    if row is None:
        return {"colors": [], "styles": [], "occasions": [], "budget_max_fen": None}
    return {
        "colors": list(row.colors or []),
        "styles": list(row.styles or []),
        "occasions": list(row.occasions or []),
        "budget_max_fen": row.budget_max_fen,
    }


def favorite_of(row: FavoriteRecord) -> dict:
    return {"kind": row.kind, "target_id": row.target_id, "created_at": utc_iso(row.created_at)}


def ensure_target(db: Session, user_id: str, kind: str, target_id: str) -> None:
    if kind == "scene":
        if not any(scene["scene_id"] == target_id for scene in load_scenes(db)):
            raise not_found()
    elif kind == "product":
        if target_id not in load_catalog(db).products:
            raise not_found()
    elif kind == "design":
        record = db.get(DesignRecord, target_id)
        if record is None or record.user_id != user_id:
            raise not_found()
    elif kind == "advice":
        record = db.get(AdviceRecord, target_id)
        if record is None or record.user_id != user_id:
            raise not_found()


@router.get("/me/profile")
def get_profile(
    request: Request,
    user_id: str = Depends(require_user),
) -> dict:
    with request.app.state.session_factory() as db:
        return preferences_of(db.get(UserPreferenceRecord, user_id))


@router.put("/me/profile")
def save_profile(
    body: PreferencesInput,
    request: Request,
    user_id: str = Depends(require_user),
) -> dict:
    with request.app.state.session_factory() as db:
        row = db.get(UserPreferenceRecord, user_id)
        if row is None:
            row = UserPreferenceRecord(user_id=user_id)
            db.add(row)
        row.colors = list(body.colors)
        row.styles = list(body.styles)
        row.occasions = list(body.occasions)
        row.budget_max_fen = body.budget_max_fen
        db.commit()
        db.refresh(row)
        return preferences_of(row)


@router.delete("/me/profile", status_code=204)
def clear_profile(
    request: Request,
    user_id: str = Depends(require_user),
) -> Response:
    with request.app.state.session_factory() as db:
        row = db.get(UserPreferenceRecord, user_id)
        if row is not None:
            db.delete(row)
        # 清除推断偏好：旧行为事件不再参与排序，收藏与订单保留。
        db.execute(delete(FeedEvent).where(FeedEvent.user_id == user_id))
        db.commit()
    return Response(status_code=204)


@router.get("/me/favorites")
def list_favorites(
    request: Request,
    kind: FavoriteKind | None = Query(default=None),
    user_id: str = Depends(require_user),
) -> dict:
    with request.app.state.session_factory() as db:
        statement = select(FavoriteRecord).where(FavoriteRecord.user_id == user_id)
        if kind is not None:
            statement = statement.where(FavoriteRecord.kind == kind)
        statement = statement.order_by(
            FavoriteRecord.created_at.desc(),
            FavoriteRecord.kind,
            FavoriteRecord.target_id,
        )
        return {"items": [favorite_of(row) for row in db.scalars(statement)], "next_cursor": None}


@router.put("/me/favorites/{kind}/{target_id}")
def put_favorite(
    kind: FavoriteKind,
    target_id: str,
    request: Request,
    user_id: str = Depends(require_user),
) -> dict:
    with request.app.state.session_factory() as db:
        ensure_target(db, user_id, kind, target_id)
        row = db.get(FavoriteRecord, (user_id, kind, target_id))
        if row is None:
            row = FavoriteRecord(user_id=user_id, kind=kind, target_id=target_id)
            db.add(row)
            db.commit()
            db.refresh(row)
        return favorite_of(row)


@router.delete("/me/favorites/{kind}/{target_id}", status_code=204)
def remove_favorite(
    kind: FavoriteKind,
    target_id: str,
    request: Request,
    user_id: str = Depends(require_user),
) -> Response:
    with request.app.state.session_factory() as db:
        row = db.get(FavoriteRecord, (user_id, kind, target_id))
        if row is not None:
            db.delete(row)
            db.commit()
    return Response(status_code=204)
