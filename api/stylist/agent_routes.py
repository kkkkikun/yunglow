"""智能搭配 Agent HTTP 路由（统一挂载于 FastAPI /api/v1 下）。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse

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
from stylist.streaming import prepare_stream_session, stream_stylist_turn

SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}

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


@router.post("/stylist/recommend/stream")
async def stylist_recommend_stream(
    body: RecommendRequest,
    request: Request,
    user_id: str = Depends(require_user),
) -> StreamingResponse:
    settings = get_settings()
    conv_id, turn_index, replayed = prepare_stream_session(
        session_factory=request.app.state.session_factory,
        user_id=user_id,
        message=body.message,
        conversation_id=body.conversation_id,
        request_key=body.request_key,
        is_refine_endpoint=False,
        settings=settings,
    )
    generator = stream_stylist_turn(
        session_factory=request.app.state.session_factory,
        user_id=user_id,
        message=body.message,
        conversation_id=conv_id,
        turn_index=turn_index,
        replayed=replayed,
        limit=body.limit,
        constraints=body.constraints,
        request_key=body.request_key,
        is_refine_endpoint=False,
        settings=settings,
    )
    return StreamingResponse(
        generator, media_type="text/event-stream; charset=utf-8", headers=SSE_HEADERS
    )


@router.post("/stylist/refine", response_model=RecommendResponse)
def stylist_refine(
    body: RefineRequest,
    request: Request,
    user_id: str = Depends(require_user),
) -> RecommendResponse:
    with request.app.state.session_factory() as db:
        return refine_outfits(db, user_id, body, settings=get_settings())


@router.post("/stylist/refine/stream")
async def stylist_refine_stream(
    body: RefineRequest,
    request: Request,
    user_id: str = Depends(require_user),
) -> StreamingResponse:
    settings = get_settings()
    conv_id, turn_index, replayed = prepare_stream_session(
        session_factory=request.app.state.session_factory,
        user_id=user_id,
        message=body.message,
        conversation_id=body.conversation_id,
        request_key=body.request_key,
        is_refine_endpoint=True,
        settings=settings,
    )
    generator = stream_stylist_turn(
        session_factory=request.app.state.session_factory,
        user_id=user_id,
        message=body.message,
        conversation_id=conv_id,
        turn_index=turn_index,
        replayed=replayed,
        limit=body.limit,
        constraints=body.constraints,
        extra_locked=body.locked_items,
        target_outfit_id=body.target_outfit_id,
        target_rank=body.target_rank,
        action_override=body.action,
        request_key=body.request_key,
        is_refine_endpoint=True,
        settings=settings,
    )
    return StreamingResponse(
        generator, media_type="text/event-stream; charset=utf-8", headers=SSE_HEADERS
    )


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
