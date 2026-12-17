from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select

from catalog.routes import require_user
from catalog.service import load_catalog
from core.models import AdviceRecord, DesignRecord, FavoriteRecord, FeedEvent, UserProfile

router = APIRouter(tags=["profile"], dependencies=[Depends(require_user)])

FavoriteKind = Literal["scene", "product", "design", "advice"]
PreferenceText = Annotated[str, Field(min_length=1, max_length=64, strict=True)]


class PreferencesInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    colors: list[PreferenceText] = Field(max_length=20)
    styles: list[PreferenceText] = Field(max_length=20)
    occasions: list[PreferenceText] = Field(max_length=20)
    budget_max_fen: int | None = Field(default=None, ge=0)


def profile_payload(profile: UserProfile | None) -> dict:
    if profile is None:
        return {"colors": [], "styles": [], "occasions": [], "budget_max_fen": None}
    return {
        "colors": profile.colors,
        "styles": profile.styles,
        "occasions": profile.occasions,
        "budget_max_fen": profile.budget_max_fen,
    }


def utc_iso(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def favorite_payload(favorite: FavoriteRecord) -> dict:
    return {
        "kind": favorite.kind,
        "target_id": favorite.target_id,
        "created_at": utc_iso(favorite.created_at),
    }


def target_is_owned_or_public(db, user_id: str, kind: FavoriteKind, target_id: str) -> bool:
    if kind == "product":
        return target_id in load_catalog().products
    if kind == "scene":
        return target_id in load_catalog().scenes
    model = DesignRecord if kind == "design" else AdviceRecord
    key = "design_id" if kind == "design" else "advice_id"
    return (
        db.scalar(select(model).where(getattr(model, key) == target_id, model.user_id == user_id))
        is not None
    )


@router.get("/me/profile")
def get_profile(
    request: Request,
    user_id: str = Depends(require_user),
) -> dict:
    with request.app.state.session_factory() as db:
        profile = db.get(UserProfile, user_id)
        return profile_payload(profile)


@router.put("/me/profile")
def put_profile(
    body: PreferencesInput,
    request: Request,
    user_id: str = Depends(require_user),
) -> dict:
    if any(
        len(values) != len(set(values)) for values in (body.colors, body.styles, body.occasions)
    ):
        raise HTTPException(status_code=422, detail="INVALID_INPUT")
    with request.app.state.session_factory() as db:
        profile = db.get(UserProfile, user_id)
        if profile is None:
            profile = UserProfile(user_id=user_id)
            db.add(profile)
        profile.colors = body.colors
        profile.styles = body.styles
        profile.occasions = body.occasions
        profile.budget_max_fen = body.budget_max_fen
        db.commit()
        db.refresh(profile)
        return profile_payload(profile)


@router.delete("/me/profile", status_code=204)
def delete_profile(
    request: Request,
    user_id: str = Depends(require_user),
) -> Response:
    with request.app.state.session_factory() as db:
        profile = db.get(UserProfile, user_id)
        max_event_revision = (
            db.scalar(select(func.max(FeedEvent.revision)).where(FeedEvent.user_id == user_id)) or 0
        )
        reset_revision = (
            max(
                max_event_revision,
                profile.feed_reset_revision if profile is not None else 0,
            )
            + 1
        )
        if profile is None:
            profile = UserProfile(user_id=user_id)
            db.add(profile)
        profile.colors = []
        profile.styles = []
        profile.occasions = []
        profile.budget_max_fen = None
        profile.feed_reset_revision = reset_revision
        db.commit()
    return Response(status_code=204)


@router.get("/me/favorites")
def get_favorites(
    request: Request,
    kind: FavoriteKind | None = Query(default=None),
    user_id: str = Depends(require_user),
) -> dict:
    statement = select(FavoriteRecord).where(FavoriteRecord.user_id == user_id)
    if kind is not None:
        statement = statement.where(FavoriteRecord.kind == kind)
    statement = statement.order_by(FavoriteRecord.created_at.desc(), FavoriteRecord.target_id)
    with request.app.state.session_factory() as db:
        favorites = list(db.scalars(statement).all())
    return {"items": [favorite_payload(item) for item in favorites], "next_cursor": None}


@router.put("/me/favorites/{kind}/{target_id}", status_code=201)
def put_favorite(
    kind: FavoriteKind,
    target_id: Annotated[str, Path(min_length=1, max_length=64)],
    request: Request,
    response: Response,
    user_id: str = Depends(require_user),
) -> dict:
    with request.app.state.session_factory() as db:
        if not target_is_owned_or_public(db, user_id, kind, target_id):
            raise HTTPException(status_code=404, detail="NOT_FOUND")
        favorite = db.get(FavoriteRecord, (user_id, kind, target_id))
        if favorite is not None:
            response.status_code = 200
            return favorite_payload(favorite)
        favorite = FavoriteRecord(user_id=user_id, kind=kind, target_id=target_id)
        db.add(favorite)
        db.commit()
        db.refresh(favorite)
        return favorite_payload(favorite)


@router.delete("/me/favorites/{kind}/{target_id}", status_code=204)
def delete_favorite(
    kind: FavoriteKind,
    target_id: Annotated[str, Path(min_length=1, max_length=64)],
    request: Request,
    user_id: str = Depends(require_user),
) -> Response:
    with request.app.state.session_factory() as db:
        favorite = db.get(FavoriteRecord, (user_id, kind, target_id))
        if favorite is not None:
            db.delete(favorite)
            db.commit()
    return Response(status_code=204)
