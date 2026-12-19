"""智能搭配 Agent HTTP 路由（统一挂载于 FastAPI /api/v1 下）。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from catalog.routes import require_user
from core.config import get_settings
from stylist.memory import delete_conversation, get_conversation_detail, load_outfit_by_id
from stylist.schemas import (
    CapabilitiesResponse,
    ConversationDetailResponse,
    OutfitDetailResponse,
    RecommendRequest,
    RecommendResponse,
    RefineRequest,
)
from stylist.service import get_capabilities, recommend_outfits, refine_outfits

router = APIRouter(tags=["stylist-agent"], dependencies=[Depends(require_user)])


@router.get("/stylist/capabilities", response_model=CapabilitiesResponse)
def stylist_capabilities() -> CapabilitiesResponse:
    return get_capabilities(get_settings())


@router.post("/stylist/recommend", response_model=RecommendResponse)
def stylist_recommend(
    body: RecommendRequest,
    request: Request,
    user_id: str = Depends(require_user),
) -> RecommendResponse:
    with request.app.state.session_factory() as db:
        return recommend_outfits(db, user_id, body, settings=get_settings())


@router.post("/stylist/refine", response_model=RecommendResponse)
def stylist_refine(
    body: RefineRequest,
    request: Request,
    user_id: str = Depends(require_user),
) -> RecommendResponse:
    with request.app.state.session_factory() as db:
        return refine_outfits(db, user_id, body, settings=get_settings())


@router.get("/stylist/outfits/{outfit_id}", response_model=OutfitDetailResponse)
def stylist_get_outfit(
    outfit_id: str,
    request: Request,
    user_id: str = Depends(require_user),
) -> OutfitDetailResponse:
    with request.app.state.session_factory() as db:
        detail = load_outfit_by_id(db, outfit_id=outfit_id, user_id=user_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    return detail


@router.get("/stylist/conversations/{conversation_id}", response_model=ConversationDetailResponse)
def stylist_get_conversation(
    conversation_id: str,
    request: Request,
    user_id: str = Depends(require_user),
) -> ConversationDetailResponse:
    with request.app.state.session_factory() as db:
        detail = get_conversation_detail(db, conversation_id=conversation_id, user_id=user_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    return detail


@router.delete("/stylist/conversations/{conversation_id}", status_code=204)
def stylist_delete_conversation(
    conversation_id: str,
    request: Request,
    user_id: str = Depends(require_user),
) -> Response:
    with request.app.state.session_factory() as db:
        deleted = delete_conversation(db, conversation_id=conversation_id, user_id=user_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    return Response(status_code=204)
