"""여행 만들기, 예시 여행, 조회, 확정과 확정 취소."""

from fastapi import APIRouter, BackgroundTasks

from app import accounts_service as accounts
from app import service
from app.auth import require_admin
from app.routers.deps import AccessDep, RepoDep, UserDep
from app.schemas import CreateTripRequest, CreateTripResponse, PayoutIn, ShareTokenResponse, TripView

router = APIRouter()


@router.post("/trips", status_code=201, response_model=CreateTripResponse)
def create_trip(
    body: CreateTripRequest, repo: RepoDep, user: UserDep, background: BackgroundTasks
) -> CreateTripResponse:
    """여행을 만들고 토큰 두 개를 한 번만 돌려준다. 로그인했으면 주인으로 기록한다.

    member_users로 친구나 함께 갔던 사람을 일행에 바로 묶고 초대 알림을 보낸다.
    """
    owner = user.id if user is not None and repo.accounts_ready() else None
    allowed = accounts.connectable_ids(repo, user) if owner and body.member_users else None
    created = service.create_trip(repo, body, owner, allowed)
    if owner and body.member_users and user is not None:
        users = {n.strip(): u for n, u in body.member_users.items()}
        background.add_task(
            accounts.deliver, repo, accounts.created_invites(created.trip_id, body.name.strip(), user, users)
        )
    return created


@router.post("/demo-trip", status_code=201, response_model=CreateTripResponse)
def create_demo_trip(repo: RepoDep) -> CreateTripResponse:
    """예시 여행을 하나 복사해 만든다."""
    return service.create_demo_trip(repo)


@router.get("/trips/{trip_id}", response_model=TripView)
def get_trip(access: AccessDep) -> TripView:
    """역할에 맞는 TripView."""
    return service.build_view(access.state, access.role, access.my_member_id)


@router.post("/trips/{trip_id}/finalize", response_model=TripView)
def finalize(access: AccessDep, background: BackgroundTasks) -> TripView:
    """정산을 확정한다."""
    require_admin(access.role)
    service.finalize(access.repo, access.state)
    actor = access.user.id if access.user else None
    background.add_task(accounts.deliver, access.repo, accounts.status_notifications(access.state, "finalized", actor))
    return service.build_view(access.state, access.role, access.my_member_id)


@router.post("/trips/{trip_id}/reopen", response_model=TripView)
def reopen(access: AccessDep, background: BackgroundTasks) -> TripView:
    """확정을 취소한다."""
    require_admin(access.role)
    service.reopen(access.repo, access.state)
    actor = access.user.id if access.user else None
    background.add_task(accounts.deliver, access.repo, accounts.status_notifications(access.state, "reopened", actor))
    return service.build_view(access.state, access.role, access.my_member_id)


@router.post("/trips/{trip_id}/share-token", response_model=ShareTokenResponse)
def rotate_share_token(access: AccessDep) -> ShareTokenResponse:
    """친구 링크를 다시 만든다. 예전 친구 링크는 바로 쓸 수 없게 된다."""
    require_admin(access.role)
    return ShareTokenResponse(share_token=service.rotate_share_token(access.repo, access.state))


@router.patch("/trips/{trip_id}/payout", response_model=TripView)
def update_payout(body: PayoutIn, access: AccessDep) -> TripView:
    """받을 계좌와 토스 아이디를 바꾼다. 확정된 여행에서도 된다."""
    require_admin(access.role)
    service.update_payout(access.repo, access.state, body, access.user.id if access.user else None)
    return service.build_view(access.state, access.role, access.my_member_id)


@router.put("/trips/{trip_id}/members/{member_id}/payout", response_model=TripView)
def set_member_payout(
    member_id: str, body: PayoutIn, access: AccessDep, background: BackgroundTasks
) -> TripView:
    """일행의 받을 계좌를 바꾼다. 계정에 묶인 일행은 본인과 총무만. 확정된 여행에서도 된다."""
    actor = access.user.id if access.user else None
    member = next((m for m in access.state.members if m.id == member_id), None)
    previous = service.member_payout(access.state, member) if member else None
    service.set_member_payout(access.repo, access.state, member_id, body, actor, access.role)
    if access.role == "member":
        background.add_task(
            accounts.deliver,
            access.repo,
            accounts.payout_notifications(access.state, member_id, actor, previous),
        )
    return service.build_view(access.state, access.role, access.my_member_id)
