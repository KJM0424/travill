"""계정, 내 여행, 계정에 저장, 초대, 알림 (docs/design-accounts.md)."""

import logging
import re
import threading
import time
import uuid
from datetime import UTC, datetime

from app import service
from app.auth import Role, account_role, linked_member_id, token_role
from app.errors import AppError
from app.identity import User
from app.repo.base import AccountRepo, AccountsNotReady, Notification, Profile, TripState
from app.schemas import (
    ClaimRequest,
    ContactOut,
    FriendOut,
    InviteRequest,
    MeOut,
    MyTrip,
    NotificationOut,
    PayoutIn,
    PayoutOut,
    UserOut,
)
from core.payment_message import format_won

logger = logging.getLogger("travill")

MAX_TRIPS = 50
MAX_NOTIFICATIONS = 50
REMIND_INTERVAL_S = 600.0
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


# ---------- 입력 ----------


def clean_email(email: str) -> str:
    """소문자로 바꾸고 모양을 본다."""
    email = email.strip().lower()
    if len(email) > 254 or not _EMAIL.match(email):
        raise AppError(422, "INVALID_REQUEST", "이메일을 확인해 주세요.")
    return email


def check_password(password: str) -> None:
    """8~72자."""
    if not 8 <= len(password) <= 72:
        raise AppError(422, "INVALID_REQUEST", "비밀번호는 8자에서 72자 사이로 적어 주세요.")


def clean_display_name(name: str) -> str:
    """1~20자."""
    name = name.strip()
    if not 1 <= len(name) <= 20:
        raise AppError(422, "INVALID_REQUEST", "이름은 1자에서 20자 사이로 적어 주세요.")
    return name


def user_out(user: User, payout: dict | None = None) -> UserOut:
    """응답용 계정."""
    return UserOut(
        id=user.id, email=user.email, display_name=user.display_name, payout=PayoutOut(**p) if (p := service.account_only(payout)) else None
    )


def mask_email(email: str) -> str:
    """ji***@example.com처럼 앞 두 글자만 남긴다."""
    local, _, domain = email.partition("@")
    return f"{local[:2]}***@{domain}"


# ---------- 내 정보 ----------


def me(repo: AccountRepo, user: User) -> MeOut:
    """내 계정, 안 읽은 알림 수, 내 여행."""
    states = repo.user_trips(user.id, MAX_TRIPS)
    unread = sum(1 for n in repo.notifications(user.id, MAX_NOTIFICATIONS) if n.read_at is None)
    return MeOut(user=user_out(user, repo.profile_payout(user.id)), unread=unread, trips=[_my_trip(s, user.id) for s in states])


def _my_trip(state: TripState, user_id: str) -> MyTrip:
    role: Role = account_role(state, user_id) or "member"
    member_id = linked_member_id(state, user_id)
    view = service.build_view(state, role, member_id)
    diff = next((b.diff for b in view.balances if b.member_id == member_id), 0)
    pending = (
        sum(1 for t in state.transfers if t.from_member_id == member_id and t.sent_at is None)
        if state.trip.status == "finalized"
        else 0
    )
    name = next((m.name for m in state.members if m.id == member_id), None)
    return MyTrip(
        trip_id=state.trip.id,
        name=state.trip.name,
        start_date=view.trip.start_date,
        end_date=view.trip.end_date,
        status=state.trip.status,
        role=role,
        member_id=member_id,
        member_name=name,
        diff=diff,
        pending_transfers=pending,
    )


def contacts(repo: AccountRepo, user: User) -> list[ContactOut]:
    """내가 낀 여행에 함께 있었던, 계정에 묶인 사람들."""
    ids: list[str] = []
    for state in repo.user_trips(user.id, MAX_TRIPS):
        for member in state.members:
            if member.user_id and member.user_id != user.id and member.user_id not in ids:
                ids.append(member.user_id)
    profiles = {p.user_id: p for p in repo.profiles(ids)}
    return [
        ContactOut(user_id=i, display_name=profiles[i].display_name, email_hint=mask_email(profiles[i].email))
        for i in ids
        if i in profiles
    ]


# ---------- 친구 ----------


def friends(repo: AccountRepo, user: User) -> list[FriendOut]:
    """내 친구. 이름순."""
    if not repo.friends_ready():
        raise AccountsNotReady()
    profiles = repo.profiles(repo.friend_ids(user.id))
    out = [
        FriendOut(
            user_id=p.user_id, display_name=p.display_name, email_hint=mask_email(p.email), has_payout=service.payout_usable(p.payout)
        )
        for p in profiles
    ]
    return sorted(out, key=lambda f: (f.display_name, f.user_id))


def add_friend(repo: AccountRepo, user: User, email: str) -> tuple[bool, Notification | None]:
    """이메일로 찾아 서로 친구가 된다. (새로 됐는지, 상대에게 보낼 알림)."""
    if not repo.friends_ready():
        raise AccountsNotReady()
    found = repo.profile_by_email(clean_email(email))
    if found is None:
        raise AppError(404, "USER_NOT_FOUND", "가입한 계정이 없어요. 가입한 이메일인지 확인해 주세요")
    if found.user_id == user.id:
        raise AppError(409, "SELF_FRIEND", "자기 자신은 친구로 등록할 수 없어요.")
    if found.user_id in repo.friend_ids(user.id):
        return False, None
    repo.add_friend(user.id, found.user_id)
    note = Notification(
        str(uuid.uuid4()), found.user_id, None, "friend_added", f"{user.display_name}님이 친구로 등록했어요", _now()
    )
    return True, note


def remove_friend(repo: AccountRepo, user: User, friend_user_id: str) -> None:
    """양쪽에서 지운다."""
    repo.remove_friend(user.id, friend_user_id)


def connectable_ids(repo: AccountRepo, user: User) -> set[str]:
    """여행 만들기의 member_users로 묶을 수 있는 계정: 친구와 함께 갔던 사람(006이 없으면 함께 갔던 사람만)."""
    return set(repo.friend_ids(user.id)) | {c.user_id for c in contacts(repo, user)}


def created_invites(trip_id: str, trip_name: str, inviter: User, member_users: dict[str, str]) -> list[Notification]:
    """여행 만들기에서 계정에 묶은 일행에게 보내는 초대 알림."""
    message = f"{inviter.display_name}님이 '{trip_name}' 정산에 초대했어요"
    return [
        Notification(str(uuid.uuid4()), u, trip_id, "invited", message, _now(), trip_name=trip_name)
        for u in member_users.values()
        if u != inviter.id
    ]


# ---------- 여행과 계정 ----------


def link_owner(repo: AccountRepo, state: TripState, user: User) -> None:
    """주인으로 기록하고 총무 일행을 그 계정에 묶는다(총무 일행이 다른 계정에 묶여 있으면 묶지 않는다)."""
    repo.set_trip_owner(state.trip.id, user.id)
    state.trip.owner_user_id = user.id
    leader = next(m for m in state.members if m.id == state.trip.leader_member_id)
    if leader.user_id in (None, user.id):
        _link(repo, state, leader.id, user.id)


def _link(repo: AccountRepo, state: TripState, member_id: str, user_id: str) -> None:
    repo.link_member(state.trip.id, member_id, user_id)
    for member in state.members:
        if member.user_id == user_id:
            member.user_id = None
    for member in state.members:
        if member.id == member_id:
            member.user_id = user_id
            if not service.payout_usable(service.member_payout(state, member)):
                _copy_default_payout(repo, state, member, user_id)


def _copy_default_payout(repo: AccountRepo, state: TripState, member, user_id: str) -> None:
    """그 일행의 계좌로 보낼 수 없고 계정의 기본 계좌로는 보낼 수 있으면 복사한다."""
    default = repo.profile_payout(user_id)
    if not service.payout_usable(default):
        return
    is_leader = member.id == state.trip.leader_member_id
    default = service.stamp_payout(default)
    repo.set_member_payout(state.trip.id, member.id, default, is_leader)
    member.payout = default
    if is_leader:
        state.trip.payout = default


def payout_notifications(
    state: TripState, member_id: str, actor_id: str | None, previous: dict | None = None
) -> list[Notification]:
    """확정된 여행에서 친구가 받을 계좌를 바꾸면, 그 사람에게 아직 안 보낸 사람들과 주인에게 알린다.

    처음 넣은 계좌(이전 값이 비어 있음)와, 은행·계좌번호가 그대로인 저장(예금주·토스 아이디만 바뀜)은 알리지 않는다.
    """
    if state.trip.status != "finalized" or not previous:
        return []
    current = next((service.member_payout(state, m) for m in state.members if m.id == member_id), None) or {}
    if all(previous.get(k) == current.get(k) for k in ("bank", "account_number")):
        return []
    members = {m.id: m for m in state.members}
    targets = [members[t.from_member_id].user_id for t in state.transfers if t.to_member_id == member_id and t.sent_at is None]
    targets.append(state.trip.owner_user_id)
    unique = [u for i, u in enumerate(targets) if u and u != actor_id and u not in targets[:i]]
    message = f"{members[member_id].name}님의 받을 계좌가 바뀌었어요. 보내기 전에 확인해 주세요"
    return [_notification(u, state, "payout_changed", message) for u in unique]


def set_default_payout(repo: AccountRepo, user: User, req: PayoutIn) -> MeOut:
    """계정의 기본 받을 계좌를 바꾼다. 빈 본문이면 지운다."""
    repo.set_profile_payout(user.id, service.stamp_payout(service.clean_payout(req.model_dump())))
    return me(repo, user)


def claim(repo: AccountRepo, state: TripState, token: str | None, user: User, req: ClaimRequest) -> Role:
    """링크로 들어온 여행을 내 계정에 묶는다. 돌려주는 값은 이 요청의 역할."""
    role = token_role(state, token) if token else None
    if role is None:
        raise AppError(404, "TRIP_NOT_FOUND", "여행을 찾을 수 없어요. 주소를 다시 확인해 주세요.")
    if role == "admin":
        if state.trip.owner_user_id not in (None, user.id):
            raise AppError(409, "ALREADY_OWNED", "이미 다른 계정에 저장된 여행이에요.")
        link_owner(repo, state, user)
        return "admin"
    member = _member(state, req.member_id)
    if member.user_id not in (None, user.id):
        raise _member_taken()
    _link(repo, state, member.id, user.id)
    return "admin" if account_role(state, user.id) == "admin" else "member"


def invite(repo: AccountRepo, state: TripState, actor: User | None, req: InviteRequest) -> Notification | None:
    """일행을 가입한 계정에 묶는다. 만들어야 할 초대 알림을 돌려준다(응답 뒤에 넣는다)."""
    member = _member(state, req.member_id)
    target = _invite_target(repo, actor, req)
    if member.user_id not in (None, target.user_id):
        raise _member_taken()
    _link(repo, state, member.id, target.user_id)
    if actor is not None and actor.id == target.user_id:
        return None
    inviter = actor.display_name if actor else _leader_name(state)
    return _notification(
        target.user_id, state, "invited", f"{inviter}님이 '{state.trip.name}' 정산에 초대했어요"
    )


def _invite_target(repo: AccountRepo, actor: User | None, req: InviteRequest) -> Profile:
    if req.email:
        found = repo.profile_by_email(clean_email(req.email))
    elif req.user_id:
        allowed = {c.user_id for c in contacts(repo, actor)} if actor else set()
        found = next(iter(repo.profiles([req.user_id])), None) if req.user_id in allowed else None
    else:
        raise AppError(422, "INVALID_REQUEST", "이메일이나 함께 갔던 사람을 골라 주세요.")
    if found is None:
        raise AppError(404, "USER_NOT_FOUND", "가입한 계정이 없어요. 링크를 보내 주세요")
    return found


def _member(state: TripState, member_id: str | None):
    member = next((m for m in state.members if m.id == member_id), None)
    if member is None:
        raise AppError(404, "MEMBER_NOT_FOUND", "이 여행에 없는 사람이에요.")
    return member


def _member_taken() -> AppError:
    return AppError(409, "MEMBER_TAKEN", "이미 다른 계정에 연결된 사람이에요.")


def _leader_name(state: TripState) -> str:
    return next(m.name for m in state.members if m.id == state.trip.leader_member_id)


# ---------- 알림 ----------


def notifications(repo: AccountRepo, user: User) -> list[NotificationOut]:
    """최근 50개."""
    return [
        NotificationOut(
            id=n.id,
            kind=n.kind,
            trip_id=n.trip_id,
            trip_name=n.trip_name,
            message=n.message,
            created_at=n.created_at,
            read=n.read_at is not None,
        )
        for n in repo.notifications(user.id, MAX_NOTIFICATIONS)
    ]


def mark_read(repo: AccountRepo, user: User) -> None:
    """모두 읽음으로."""
    repo.mark_read(user.id, _now())


def deliver(repo: AccountRepo, items: list[Notification | None]) -> None:
    """응답 뒤 작업. 실패해도 원래 요청에는 영향이 없다."""
    rows = [n for n in items if n is not None]
    if not rows:
        return
    try:
        repo.add_notifications(rows)
    except Exception as exc:  # noqa: BLE001
        logger.warning("notifications write failed: %s", type(exc).__name__)


def _linked_and_owner(state: TripState) -> list[str]:
    ids = [m.user_id for m in state.members if m.user_id]
    if state.trip.owner_user_id and state.trip.owner_user_id not in ids:
        ids.append(state.trip.owner_user_id)
    return ids


def status_notifications(state: TripState, kind: str, actor_id: str | None) -> list[Notification]:
    """확정(finalized)과 확정 취소(reopened). 묶인 일행 전원과 주인, 자기 자신은 빼고."""
    message = (
        f"'{state.trip.name}' 정산이 확정됐어요. 보낼 돈을 확인해 주세요"
        if kind == "finalized"
        else f"'{state.trip.name}' 정산이 다시 열렸어요"
    )
    return [_notification(u, state, kind, message) for u in _linked_and_owner(state) if u != actor_id]


def sent_notifications(state: TripState, transfer_id: str, actor_id: str | None) -> list[Notification]:
    """송금 완료 표시. 받는 사람과 주인에게. 이름은 송금의 보내는 사람 이름."""
    transfer = next((t for t in state.transfers if t.id == transfer_id), None)
    if transfer is None:
        return []
    members = {m.id: m for m in state.members}
    message = f"{members[transfer.from_member_id].name}님이 {format_won(transfer.amount)}을 보냈다고 표시했어요"
    targets = [members[transfer.to_member_id].user_id, state.trip.owner_user_id]
    unique = [u for i, u in enumerate(targets) if u and u != actor_id and u not in targets[:i]]
    return [_notification(u, state, "sent", message) for u in unique]


class RemindLimiter:
    """같은 송금은 10분에 한 번."""

    def __init__(self, interval_s: float = REMIND_INTERVAL_S) -> None:
        self._interval = interval_s
        self._last: dict[str, float] = {}
        self._lock = threading.Lock()

    def allow(self, transfer_id: str) -> bool:
        """허용하면 지금을 기록한다."""
        now = time.monotonic()
        with self._lock:
            last = self._last.get(transfer_id)
            if last is not None and now - last < self._interval:
                return False
            self._last[transfer_id] = now
            return True


def remind(state: TripState, transfer_id: str, actor_id: str | None, limiter: RemindLimiter) -> Notification | None:
    """아직 안 보낸 송금의 보내는 사람에게 재촉 알림."""
    if state.trip.status != "finalized":
        raise AppError(409, "NOT_FINALIZED", "아직 정산을 확정하지 않았어요.")
    transfer = next((t for t in state.transfers if t.id == transfer_id), None)
    if transfer is None:
        raise AppError(404, "TRANSFER_NOT_FOUND", "송금 내역을 찾을 수 없어요.")
    if transfer.sent_at is not None:
        raise AppError(409, "ALREADY_SENT", "이미 보낸 송금이에요.")
    sender = next(m for m in state.members if m.id == transfer.from_member_id)
    if sender.user_id is None:
        raise AppError(409, "NOT_LINKED", "계정이 연결되지 않은 친구예요. 링크를 보내 주세요")
    if not limiter.allow(transfer_id):
        raise AppError(429, "RATE_LIMITED", "재촉은 10분에 한 번 할 수 있어요.")
    if sender.user_id == actor_id:
        return None
    message = f"'{state.trip.name}' 정산에서 {format_won(transfer.amount)}을 아직 보내지 않았어요"
    return _notification(sender.user_id, state, "reminder", message)


def _notification(user_id: str, state: TripState, kind: str, message: str) -> Notification:
    return Notification(str(uuid.uuid4()), user_id, state.trip.id, kind, message, _now(), trip_name=state.trip.name)


def _now() -> datetime:
    # 같은 초에 생긴 알림도 순서가 흔들리지 않게 마이크로초를 남긴다.
    return datetime.now(UTC)
