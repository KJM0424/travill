"""라우터 공통: 저장소, 설정, 토큰으로 역할과 여행 읽기."""

from typing import Annotated

from fastapi import Depends, Header, Request

from app.auth import Role, resolve
from app.config import Settings
from app.repo.base import TripRepo, TripState


def get_repo(request: Request) -> TripRepo:
    """앱에 붙은 저장소."""
    return request.app.state.repo


def get_settings(request: Request) -> Settings:
    """앱에 붙은 설정."""
    return request.app.state.settings


class Access:
    """토큰으로 정한 역할과 그 여행의 행. 서비스가 쓰기와 같은 변경을 state에도 반영한다."""

    def __init__(self, role: Role, state: TripState, repo: TripRepo) -> None:
        self.role = role
        self.state = state
        self.repo = repo


def get_access(
    trip_id: str,
    repo: Annotated[TripRepo, Depends(get_repo)],
    x_trip_token: Annotated[str | None, Header()] = None,
) -> Access:
    """x-trip-token으로 역할을 정한다. 틀리면 404."""
    role, state = resolve(repo, trip_id, x_trip_token)
    return Access(role, state, repo)


AccessDep = Annotated[Access, Depends(get_access)]
RepoDep = Annotated[TripRepo, Depends(get_repo)]
SettingsDep = Annotated[Settings, Depends(get_settings)]
