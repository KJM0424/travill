"""x-trip-token → 역할. 토큰 원문은 저장하지 않고 SHA-256 해시만 비교한다."""

import hashlib
import hmac
import secrets
import uuid
from typing import Literal

from app.errors import AppError
from app.repo.base import TripRepo, TripState

Role = Literal["admin", "member"]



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
    return resolve_access(repo, trip_id, token, None)


def resolve_access(
    repo: TripRepo, trip_id: str, token: str | None, user_id: str | None
) -> tuple[Role, TripState]:
    """x-trip-token 또는 로그인한 계정으로 역할을 정한다. 둘 다 오면 더 높은 권한. 아니면 404."""
    if (not token and not user_id) or not is_uuid(trip_id):
        raise _not_found()
    state = repo.get_state(trip_id)
    if state is None:
        raise _not_found()
    roles = set()
    if token:
        roles.add(token_role(state, token))
    if user_id:
        roles.add(account_role(state, user_id))
    if "admin" in roles:
        return "admin", state
    if "member" in roles:
        return "member", state
    raise _not_found()


def token_role(state: TripState, token: str) -> Role | None:
    """토큰이 맞으면 그 역할."""
    digest = hash_token(token)
    # 두 해시를 모두 비교해 어느 쪽이 맞았는지 시간 차로 드러나지 않게 한다.
    is_admin = hmac.compare_digest(digest, state.trip.admin_token_hash)
    is_member = hmac.compare_digest(digest, state.trip.share_token_hash)
    if is_admin:
        return "admin"
    if is_member:
        return "member"
    return None


def account_role(state: TripState, user_id: str) -> Role | None:
    """주인이면 admin, 묶인 일행이면 member."""
    if state.trip.owner_user_id == user_id:
        return "admin"
    if any(m.user_id == user_id for m in state.members):
        return "member"
    return None


def linked_member_id(state: TripState, user_id: str | None) -> str | None:
    """그 계정에 묶인 일행의 id."""
    if not user_id:
        return None
    return next((m.id for m in state.members if m.user_id == user_id), None)


def require_admin(role: Role) -> None:
    """총무가 아니면 403."""
    if role != "admin":
        raise AppError(403, "ADMIN_ONLY", "총무만 할 수 있어요.")


def _not_found() -> AppError:
    return AppError(404, "TRIP_NOT_FOUND", "여행을 찾을 수 없어요. 주소를 다시 확인해 주세요.")
