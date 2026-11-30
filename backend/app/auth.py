"""x-trip-token → 역할. 토큰 원문은 저장하지 않고 SHA-256 해시만 비교한다."""

import hashlib
import hmac
import secrets
import uuid
from typing import Literal

from app.errors import AppError
from app.repo.base import TripRepo, TripState

Role = Literal["admin", "member"]

TRIP_NOT_FOUND = AppError(404, "TRIP_NOT_FOUND", "여행을 찾을 수 없어요. 주소를 다시 확인해 주세요.")


def new_token() -> str:
    """새 여행 토큰 원문."""
    return secrets.token_urlsafe(24)


def hash_token(token: str) -> str:
    """DB에 저장할 토큰 해시."""
    return hashlib.sha256(token.encode()).hexdigest()


def is_uuid(value: str) -> bool:
    """value가 uuid 모양인지."""
    try:
        uuid.UUID(value)
    except ValueError:
        return False
    return True


def resolve(repo: TripRepo, trip_id: str, token: str | None) -> tuple[Role, TripState]:
    """토큰으로 역할을 정한다. 여행이 없거나 토큰이 틀리면 둘 다 404."""
    if not token or not is_uuid(trip_id):
        raise _not_found()
    state = repo.get_state(trip_id)
    if state is None:
        raise _not_found()
    digest = hash_token(token)
    # 두 해시를 모두 비교해 어느 쪽이 맞았는지 시간 차로 드러나지 않게 한다.
    is_admin = hmac.compare_digest(digest, state.trip.admin_token_hash)
    is_member = hmac.compare_digest(digest, state.trip.share_token_hash)
    if is_admin:
        return "admin", state
    if is_member:
        return "member", state
    raise _not_found()


def require_admin(role: Role) -> None:
    """총무가 아니면 403."""
    if role != "admin":
        raise AppError(403, "ADMIN_ONLY", "총무만 할 수 있어요.")


def _not_found() -> AppError:
    return AppError(TRIP_NOT_FOUND.status_code, TRIP_NOT_FOUND.error_code, TRIP_NOT_FOUND.message)
