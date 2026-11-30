"""영수증 사진 한 장을 읽어 결제를 만든다. 사진은 메모리에서만 다룬다."""

import asyncio
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Header, Request
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser
from starlette.concurrency import run_in_threadpool

from app import service
from app.auth import Role, linked_member_id, require_admin, resolve_access
from app.errors import AppError
from app.recognition import service as recognition
from app.repo.base import TripState
from app.routers.deps import RepoDep, SettingsDep, UserDep
from app.schemas import TripView

router = APIRouter()

MAX_IMAGE_BYTES = 10 * 1024 * 1024
# multipart 경계와 머리글이 차지할 여유.
MAX_BODY_BYTES = MAX_IMAGE_BYTES + 64 * 1024


def _too_large() -> AppError:
    return AppError(413, "IMAGE_TOO_LARGE", "사진은 10MB까지 올릴 수 있어요.")


async def read_image(request: Request) -> bytes:
    """본문을 상한까지만 메모리로 읽고 file 필드의 바이트를 꺼낸다. 디스크 임시 파일을 만들지 않는다."""
    length = request.headers.get("content-length")
    if length and length.isdigit() and int(length) > MAX_BODY_BYTES:
        raise _too_large()
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            raise _too_large()

    async def stream():
        yield bytes(body)

    parser = MultiPartParser(request.headers, stream(), max_files=1, max_fields=5)
    # 기본값(1MB)을 넘으면 Starlette가 사진을 임시 파일로 옮긴다. 상한보다 크게 잡아 메모리에만 둔다.
    parser.spool_max_size = MAX_BODY_BYTES + 1
    try:
        form = await parser.parse()
    except (MultiPartException, KeyError, ValueError):
        raise AppError(422, "INVALID_REQUEST", "사진 파일을 file 필드로 보내 주세요.") from None
    try:
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise AppError(422, "INVALID_REQUEST", "사진 파일을 file 필드로 보내 주세요.")
        return await upload.read()
    finally:
        await form.close()


def _client_ip(request: Request) -> str:
    # Render 프록시가 붙이는 X-Forwarded-For의 마지막 값이 실제 접속 주소다. 앞쪽 값은 위조할 수 있다.
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[-1].strip()
    return request.client.host if request.client else "unknown"


@router.post("/trips/{trip_id}/receipts", status_code=201, response_model=TripView)
async def upload_receipt(
    trip_id: str,
    request: Request,
    repo: RepoDep,
    settings: SettingsDep,
    background: BackgroundTasks,
    user: UserDep,
    x_trip_token: Annotated[str | None, Header()] = None,
) -> TripView:
    """사진을 읽어 결제를 만든다. 결제한 사람은 총무, 참여는 전원."""
    # 여행 읽기(Supabase 왕복)와 사진 받기는 서로 기다릴 필요가 없어 동시에 한다.
    # 인식기는 권한과 상태를 확인한 뒤에만 부른다.
    access = asyncio.ensure_future(run_in_threadpool(resolve_access, repo, trip_id, x_trip_token, user.id if user else None))
    try:
        raw = await read_image(request)
    except AppError:
        await _check_access(access)  # 토큰이 틀렸으면 크기 오류보다 404가 먼저다.
        raise
    except BaseException:
        access.cancel()
        raise
    role, state = await _check_access(access)
    receipt = await run_in_threadpool(
        recognition.recognize_upload,
        raw,
        trip_id=state.trip.id,
        request_id=request.state.request_id,
        client_ip=_client_ip(request),
        background=background,
    )
    await run_in_threadpool(service.add_receipt_expense, repo, state, receipt, raw, settings.log_hmac_key)
    return service.build_view(state, role, linked_member_id(state, user.id if user else None))


async def _check_access(access: "asyncio.Future[tuple[Role, TripState]]") -> tuple[Role, TripState]:
    role, state = await access
    require_admin(role)
    service.check_can_upload(state)
    return role, state
