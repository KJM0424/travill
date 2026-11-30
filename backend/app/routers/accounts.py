"""가입, 로그인, 내 정보, 계정에 저장, 초대, 알림, 재촉 (docs/design-accounts.md)."""

from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Header, Request

from app import accounts_service as accounts
from app import service
from app.auth import require_admin, resolve_access
from app.errors import AppError
from app.identity import Session
from app.repo.base import AccountsNotReady, Profile
from app.routers.deps import AccessDep, AuthDep, RepoDep, RequiredUserDep
from app.routers.receipts import _client_ip
from app.schemas import (
    ClaimRequest,
    ContactOut,
    InviteRequest,
    LoginRequest,
    MeOut,
    NotificationOut,
    PayoutIn,
    RefreshRequest,
    SessionOut,
    SignupRequest,
    TripView,
)

router = APIRouter()


def _limit(request: Request) -> None:
    if not request.app.state.auth_limiter.allow(_client_ip(request)):
        raise AppError(429, "RATE_LIMITED", "잠시 뒤에 다시 해 주세요.")


def _session(session: Session) -> SessionOut:
    return SessionOut(
        access_token=session.access_token,
        refresh_token=session.refresh_token,
        expires_in=session.expires_in,
        user=accounts.user_out(session.user),
    )


@router.post("/auth/signup", status_code=201, response_model=SessionOut)
def signup(body: SignupRequest, request: Request, repo: RepoDep, auth: AuthDep) -> SessionOut:
    """계정을 만들고 바로 로그인한다. 확인 메일은 보내지 않는다."""
    _limit(request)
    email = accounts.clean_email(body.email)
    accounts.check_password(body.password)
    name = accounts.clean_display_name(body.display_name)
    if not repo.accounts_ready():
        raise AccountsNotReady()
    session = auth.signup(email, body.password, name)
    repo.upsert_profile(Profile(session.user.id, email, name))
    return _session(session)


@router.post("/auth/login", response_model=SessionOut)
def login(body: LoginRequest, request: Request, auth: AuthDep) -> SessionOut:
    """이메일과 비밀번호로 로그인한다."""
    _limit(request)
    return _session(auth.login(body.email.strip().lower(), body.password))


@router.post("/auth/refresh", response_model=SessionOut)
def refresh(body: RefreshRequest, auth: AuthDep) -> SessionOut:
    """refresh token으로 새 세션."""
    return _session(auth.refresh(body.refresh_token))


@router.get("/me", response_model=MeOut)
def me(user: RequiredUserDep, repo: RepoDep) -> MeOut:
    """내 계정, 안 읽은 알림 수, 내 여행."""
    return accounts.me(repo, user)


@router.put("/me/payout", response_model=MeOut)
def set_my_payout(body: PayoutIn, user: RequiredUserDep, repo: RepoDep) -> MeOut:
    """계정의 기본 받을 계좌. 계정이 일행에 묶일 때 그 일행의 계좌가 비어 있으면 복사된다."""
    return accounts.set_default_payout(repo, user, body)


@router.get("/me/contacts", response_model=list[ContactOut])
def contacts(user: RequiredUserDep, repo: RepoDep) -> list[ContactOut]:
    """함께 갔던, 계정에 묶인 사람들."""
    return accounts.contacts(repo, user)


@router.get("/me/notifications", response_model=list[NotificationOut])
def notifications(user: RequiredUserDep, repo: RepoDep) -> list[NotificationOut]:
    """최근 알림 50개."""
    return accounts.notifications(repo, user)


@router.post("/me/notifications/read")
def read_notifications(user: RequiredUserDep, repo: RepoDep) -> dict:
    """모두 읽음으로."""
    accounts.mark_read(repo, user)
    return {}


@router.post("/trips/{trip_id}/claim", response_model=TripView)
def claim(
    trip_id: str,
    user: RequiredUserDep,
    repo: RepoDep,
    body: ClaimRequest | None = None,
    x_trip_token: Annotated[str | None, Header()] = None,
) -> TripView:
    """링크로 들어온 여행을 내 계정에 묶는다."""
    if not repo.accounts_ready():
        raise AccountsNotReady()
    _, state = resolve_access(repo, trip_id, x_trip_token, user.id)
    role = accounts.claim(repo, state, x_trip_token, user, body or ClaimRequest())
    return service.build_view(state, role, accounts.linked_member_id(state, user.id))


@router.post("/trips/{trip_id}/invites", response_model=TripView)
def invite(body: InviteRequest, access: AccessDep, background: BackgroundTasks) -> TripView:
    """일행 한 명을 가입한 계정에 묶고 초대 알림을 만든다."""
    require_admin(access.role)
    if not access.repo.accounts_ready():
        raise AccountsNotReady()
    note = accounts.invite(access.repo, access.state, access.user, body)
    background.add_task(accounts.deliver, access.repo, [note])
    return service.build_view(access.state, access.role, access.my_member_id)


@router.post("/trips/{trip_id}/transfers/{transfer_id}/remind")
def remind(transfer_id: str, access: AccessDep, request: Request, background: BackgroundTasks) -> dict:
    """안 보낸 송금의 보내는 사람에게 재촉 알림."""
    require_admin(access.role)
    if not access.repo.accounts_ready():
        raise AccountsNotReady()
    actor = access.user.id if access.user else None
    note = accounts.remind(access.state, transfer_id, actor, request.app.state.remind_limiter)
    background.add_task(accounts.deliver, access.repo, [note])
    return {}
