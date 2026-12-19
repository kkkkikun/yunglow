from contextlib import asynccontextmanager
from profile.routes import router as profile_router
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from catalog.routes import router as catalog_router
from core.config import get_settings
from core.database import build_session_factory
from core.sessions import COOKIE_NAME, create_or_reuse_session, revoke_session
from design.routes import router as design_router
from discovery.routes import router as discovery_router
from merchant.routes import router as merchant_router
from merchant.service import seed_catalog
from orders.routes import router as orders_router
from stylist.agent_routes import router as stylist_agent_router
from stylist.outfits import router as outfits_router
from stylist.routes import router as stylist_router


def create_app(database_url: str | None = None) -> FastAPI:
    settings = get_settings()
    session_factory = build_session_factory(database_url or settings.database_url)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        seed_catalog(session_factory)
        yield

    app = FastAPI(title="YUNGLOW API", version="0.1.0", lifespan=lifespan)
    app.state.session_factory = session_factory
    app.include_router(catalog_router, prefix="/api/v1")
    app.include_router(design_router, prefix="/api/v1")
    app.include_router(discovery_router, prefix="/api/v1")
    app.include_router(orders_router, prefix="/api/v1")
    app.include_router(profile_router, prefix="/api/v1")
    # 静态路径（如 /stylist/capabilities、/stylist/recommend）必须在 /stylist/{advice_id} 之前注册
    app.include_router(stylist_agent_router, prefix="/api/v1")
    app.include_router(outfits_router, prefix="/api/v1")
    app.include_router(stylist_router, prefix="/api/v1")
    app.include_router(merchant_router, prefix="/api/v1")

    @app.middleware("http")
    async def request_contract(request: Request, call_next):
        request.state.request_id = request.headers.get("X-Request-ID") or uuid4().hex
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            origin = request.headers.get("Origin")
            expected_origin = str(request.base_url).rstrip("/")
            if origin is None or origin.rstrip("/") != expected_origin:
                return error_response(
                    403,
                    "FORBIDDEN",
                    "请求来源校验失败",
                    request.state.request_id,
                )
        response = await call_next(request)
        response.headers["X-Request-ID"] = request.state.request_id
        return response

    @app.exception_handler(HTTPException)
    async def handle_http_error(request: Request, exception: HTTPException) -> JSONResponse:
        code = exception.detail if isinstance(exception.detail, str) else "REQUEST_FAILED"
        message = {
            "LOGIN_REQUIRED": "请先建立匿名会话",
            "NOT_FOUND": "请求的资源不存在",
            "INVALID_INPUT": "请求字段或定制组合无效",
            "REVIEW_REQUIRED": "商品尚未通过发布审核",
            "REQUOTE": "商品信息已变化，请重新报价",
            "SOLD_OUT": "商品当前不可购买",
            "CATALOG_UNAVAILABLE": "样衣目录暂时不可用，请稍后重试",
        }.get(code, "请求无法完成")
        return error_response(
            exception.status_code,
            code,
            message,
            request.state.request_id,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(request: Request, _: RequestValidationError) -> JSONResponse:
        return error_response(
            422,
            "INVALID_INPUT",
            "请求字段无效",
            request.state.request_id,
        )

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.post("/api/v1/sessions", status_code=200)
    def create_session(request: Request, response: Response) -> dict[str, str]:
        token = request.cookies.get(COOKIE_NAME)
        with session_factory() as db:
            token, user_id, created = create_or_reuse_session(db, token, settings.session_ttl_hours)
        response.status_code = 201 if created else 200
        response.set_cookie(
            COOKIE_NAME,
            token,
            httponly=True,
            secure=settings.app_env != "dev",
            samesite="lax",
            max_age=settings.session_ttl_hours * 3600,
            path="/",
        )
        return {"user_id": user_id}

    @app.delete("/api/v1/sessions", status_code=204)
    def delete_session(request: Request, response: Response) -> Response:
        with session_factory() as db:
            revoke_session(db, request.cookies.get(COOKIE_NAME))
        response.delete_cookie(
            COOKIE_NAME,
            path="/",
            httponly=True,
            secure=settings.app_env != "dev",
            samesite="lax",
        )
        response.status_code = 204
        return response

    return app


app = create_app()


def error_response(status_code: int, code: str, message: str, request_id: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"code": code, "message": message, "request_id": request_id, "retryable": False},
        headers={"X-Request-ID": request_id},
    )
