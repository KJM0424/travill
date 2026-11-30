"""앱 생성: 미들웨어(request_id, 고정 500), CORS, 오류 형식, 라우터 등록."""

import logging
import traceback
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import Settings, get_settings
from app.errors import AppError
from app.repo.base import TripRepo
from app.accounts_service import RemindLimiter
from app.identity import AuthProvider, MemoryAuth, MinuteLimiter, SupabaseAuth
from app.repo.base import AccountsNotReady
from app.routers import accounts, expenses, receipts, transfers, trips
from app.warmup import warm_up

logger = logging.getLogger("travill")


def _error(status_code: int, error_code: str, message: str) -> JSONResponse:
    return JSONResponse({"error_code": error_code, "message": message}, status_code=status_code)


def _where(exc: BaseException) -> str:
    """예외가 난 마지막 위치(파일:줄). str(exc)에는 입력이 실릴 수 있어 쓰지 않는다."""
    frames = traceback.extract_tb(exc.__traceback__)
    if not frames:
        return "?"
    last = frames[-1]
    return f"{last.filename.rsplit('/', 1)[-1]}:{last.lineno}"


def build_repo(settings: Settings) -> TripRepo:
    """설정에 맞는 저장소."""
    if settings.repo == "memory":
        from app.repo.memory import MemoryRepo

        return MemoryRepo()
    from app.repo.supabase import SupabaseRepo

    return SupabaseRepo(
        settings.supabase_url, settings.supabase_service_role_key, timeout_s=settings.supabase_timeout_s
    )


def build_auth(settings: Settings) -> AuthProvider:
    """설정에 맞는 인증 구현."""
    if settings.repo == "memory":
        return MemoryAuth()
    return SupabaseAuth(settings.supabase_url, settings.supabase_service_role_key, timeout_s=settings.supabase_timeout_s)


def create_app(
    settings: Settings | None = None, repo: TripRepo | None = None, auth: AuthProvider | None = None
) -> FastAPI:
    """FastAPI 앱을 만든다. 필요한 환경 변수가 비면 이름만 담아 실패한다."""
    settings = settings or get_settings()
    missing = settings.missing_required()
    if missing:
        raise RuntimeError(f"환경 변수가 비어 있어요: {', '.join(missing)}")

    repo = repo or build_repo(settings)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        await run_in_threadpool(warm_up, settings, repo)
        yield

    app = FastAPI(title="Travill API", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.settings = settings
    app.state.repo = repo
    app.state.auth = auth or build_auth(settings)
    app.state.auth_limiter = MinuteLimiter(10)
    app.state.friend_limiter = MinuteLimiter(10)
    app.state.remind_limiter = RemindLimiter()

    # 나중에 더한 미들웨어가 바깥에 선다. CORS를 먼저 더해 request_id가 CORS 응답에도 붙게 한다.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.origins,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
        allow_headers=["content-type", "x-trip-token", "authorization"],
        expose_headers=["x-request-id"],
    )

    @app.middleware("http")
    async def request_id(request: Request, call_next):
        rid = str(uuid.uuid4())
        request.state.request_id = rid
        try:
            response = await call_next(request)
        except Exception as exc:  # noqa: BLE001
            logger.error("unhandled %s at %s request_id=%s", type(exc).__name__, _where(exc), rid)
            response = _error(500, "INTERNAL_ERROR", "잠시 문제가 생겼어요. 조금 뒤에 다시 해 주세요.")
        response.headers["x-request-id"] = rid
        return response

    @app.exception_handler(AccountsNotReady)
    async def accounts_not_ready(_: Request, __: AccountsNotReady) -> JSONResponse:
        return _error(503, "ACCOUNTS_NOT_READY", "계정 기능을 준비하고 있어요. 링크로는 계속 쓸 수 있어요.")

    @app.exception_handler(AppError)
    async def app_error(_: Request, exc: AppError) -> JSONResponse:
        return _error(exc.status_code, exc.error_code, exc.message)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_: Request, __: RequestValidationError) -> JSONResponse:
        return _error(422, "INVALID_REQUEST", "입력을 확인해 주세요.")

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        if exc.status_code == 404:
            return _error(404, "NOT_FOUND", "없는 주소예요.")
        if exc.status_code == 405:
            return _error(405, "METHOD_NOT_ALLOWED", "지원하지 않는 요청이에요.")
        return _error(exc.status_code, "HTTP_ERROR", "요청을 처리할 수 없어요.")

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "recognizer": settings.recognizer, "prompt_version": settings.prompt_version}

    for module in (trips, expenses, transfers, receipts, accounts):
        app.include_router(module.router, prefix="/api")
    return app


def __getattr__(name: str) -> FastAPI:
    # uvicorn app.main:app이 처음 읽을 때 만든다. 테스트는 create_app을 직접 부른다.
    if name != "app":
        raise AttributeError(name)
    # 서버로 뜰 때만 앱 로그(인식 결과, 준비 시간)를 표준 출력으로 보낸다. 입력 내용은 로그에 쓰지 않는다.
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    try:
        instance = create_app()
    except RuntimeError as exc:
        # 메시지에는 빈 환경 변수의 이름만 있다.
        logger.critical("%s", exc)
        raise SystemExit(1) from None
    globals()["app"] = instance
    return instance
