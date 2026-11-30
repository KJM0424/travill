"""라우터 공통: 저장소, 설정, 토큰으로 역할과 여행 읽기."""

from typing import Annotated

from fastapi import Depends, Header, Request

from app.auth import Role, linked_member_id, resolve_access
from app.config import Settings
from app.identity import AuthProvider, User, session_expired
from app.repo.base import TripRepo, TripState


def get_repo(request: Request) -> TripRepo:
    """앱에 붙은 저장소."""
    return request.app.state.repo


def get_settings(request: Request) -> Settings:
    """앱에 붙은 설정."""
    return request.app.state.settings


def get_auth(request: Request) -> AuthProvider:
    """앱에 붙은 인증 구현."""
    return request.app.state.auth


def get_user(
    auth: Annotated[AuthProvider, Depends(get_auth)],
    authorization: Annotated[str | None, Header()] = None,
) -> User | None:
    """Bearer가 있으면 그 계정. 없으면 None. 틀리거나 만료면 401."""
    if authorization is None:
        return None
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise session_expired()
    return auth.verify(token.strip())


def require_user(user: Annotated[User | None, Depends(get_user)]) -> User:
    """로그인이 필요한 요청."""
    if user is None:
        raise session_expired()
    return user


class Access:
    """역할, 그 여행의 행, 로그인한 계정. 서비스가 쓰기와 같은 변경을 state에도 반영한다."""

    def __init__(self, role: Role, state: TripState, repo: TripRepo, user: User | None = None) -> None:
        self.role = role
        self.state = state
        self.repo = repo
        self.user = user

    @property
    def my_member_id(self) -> str | None:
        """로그인한 계정에 묶인 일행."""
        return linked_member_id(self.state, self.user.id if self.user else None)


def get_access(
    trip_id: str,
    repo: Annotated[TripRepo, Depends(get_repo)],
    user: Annotated[User | None, Depends(get_user)],
    x_trip_token: Annotated[str | None, Header()] = None,
) -> Access:
    """x-trip-token 또는 Bearer로 역할을 정한다. 틀리면 404."""
    role, state = resolve_access(repo, trip_id, x_trip_token, user.id if user else None)
    return Access(role, state, repo, user)


AccessDep = Annotated[Access, Depends(get_access)]
RepoDep = Annotated[TripRepo, Depends(get_repo)]
SettingsDep = Annotated[Settings, Depends(get_settings)]
UserDep = Annotated[User | None, Depends(get_user)]
RequiredUserDep = Annotated[User, Depends(require_user)]
AuthDep = Annotated[AuthProvider, Depends(get_auth)]
