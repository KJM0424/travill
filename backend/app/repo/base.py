"""저장소 계약. 행 모양은 supabase/001_init.sql의 테이블과 같다."""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Protocol


@dataclass
class TripRow:
    id: str
    name: str
    start_date: str
    end_date: str
    leader_member_id: str
    payout: dict[str, Any] | None
    status: str
    admin_token_hash: str
    share_token_hash: str
    is_demo: bool = False
    owner_user_id: str | None = None


@dataclass
class MemberRow:
    id: str
    trip_id: str
    name: str
    position: int
    user_id: str | None = None
    payout: dict[str, Any] | None = None


@dataclass
class ExpenseRow:
    id: str
    trip_id: str
    source: str
    merchant_name: str
    merchant_address: str | None
    paid_at: datetime | None
    time_known: bool
    amount: int
    category: str
    payer_member_id: str
    excluded: bool
    image_hash: str | None
    warnings: list[str]
    participant_ids: list[str] = field(default_factory=list)


@dataclass
class TransferRow:
    id: str
    trip_id: str
    from_member_id: str
    to_member_id: str
    amount: int
    sent_at: datetime | None = None


@dataclass
class Profile:
    user_id: str
    email: str
    display_name: str
    payout: dict[str, Any] | None = None


@dataclass
class Notification:
    id: str
    user_id: str
    trip_id: str | None
    kind: str
    message: str
    created_at: datetime
    read_at: datetime | None = None
    trip_name: str | None = None


class AccountsNotReady(Exception):
    """003_accounts.sql을 실행하지 않은 DB. 계정 기능만 503이 된다."""


@dataclass
class TripState:
    """한 여행의 모든 행. 요청마다 한 번 읽는다."""

    trip: TripRow
    members: list[MemberRow]
    expenses: list[ExpenseRow]
    transfers: list[TransferRow]


# update_expense가 받는 열 이름. 참여자는 participant_ids로 따로 받는다.
EXPENSE_FIELDS = (
    "merchant_name",
    "merchant_address",
    "paid_at",
    "time_known",
    "amount",
    "category",
    "payer_member_id",
    "excluded",
)


class TripRepo(Protocol):
    def create_trip(self, trip: TripRow, members: list[MemberRow]) -> None:
        """여행과 사람을 만든다."""
        ...

    def get_state(self, trip_id: str) -> TripState | None:
        """여행 하나의 모든 행. 없으면 None."""
        ...

    def add_expenses(self, expenses: list[ExpenseRow]) -> None:
        """결제와 참여자를 넣는다."""
        ...

    def update_expense(
        self, trip_id: str, expense_id: str, fields: dict[str, Any], participant_ids: list[str] | None
    ) -> None:
        """결제의 준 열만 바꾼다. participant_ids가 있으면 참여자를 통째로 바꾼다."""
        ...

    def delete_expense(self, trip_id: str, expense_id: str) -> None:
        """결제를 지운다."""
        ...

    def set_participant(self, expense_id: str, member_id: str, joined: bool) -> None:
        """참여자 한 명을 넣거나 뺀다."""
        ...

    def finalize(self, trip_id: str, transfers: list[TransferRow]) -> None:
        """송금 행을 갈아 끼우고 status를 finalized로 바꾼다. 한 번에 일어난다."""
        ...

    def reopen(self, trip_id: str) -> None:
        """송금 행을 지우고 status를 open으로 바꾼다. 한 번에 일어난다."""
        ...

    def set_sent(self, trip_id: str, transfer_id: str, sent_at: datetime | None) -> None:
        """송금 완료 시각을 적거나 지운다."""
        ...

    def set_payout(self, trip_id: str, payout: dict[str, Any] | None) -> None:
        """받을 계좌와 토스 아이디를 통째로 바꾼다."""
        ...

    def set_share_token_hash(self, trip_id: str, share_token_hash: str) -> None:
        """친구 토큰의 해시를 바꾼다. 예전 친구 링크는 바로 쓸 수 없게 된다."""
        ...

    def member_payout_ready(self) -> bool:
        """004_member_payout.sql이 적용됐는지."""
        ...

    def set_member_payout(
        self, trip_id: str, member_id: str, payout: dict[str, Any] | None, is_leader: bool
    ) -> None:
        """일행의 받을 계좌. 총무 일행이면 trips.payout도 같이 바꾼다.

        004가 없는 DB에서는 총무 일행만 된다(trips.payout). 나머지는 AccountsNotReady.
        """
        ...


class AccountRepo(Protocol):
    """계정 기능의 저장소. 003을 실행하지 않은 DB에서는 AccountsNotReady를 낸다."""

    def accounts_ready(self) -> bool:
        """003_accounts.sql이 적용됐는지."""
        ...

    def upsert_profile(self, profile: Profile) -> None:
        """가입한 계정의 이메일과 이름."""
        ...

    def profile_by_email(self, email: str) -> Profile | None:
        """이메일로 계정 찾기."""
        ...

    def profiles(self, user_ids: list[str]) -> list[Profile]:
        """여러 계정."""
        ...

    def set_trip_owner(self, trip_id: str, user_id: str) -> None:
        """여행의 주인."""
        ...

    def profile_payout(self, user_id: str) -> dict[str, Any] | None:
        """계정의 기본 받을 계좌. 004가 없으면 None."""
        ...

    def set_profile_payout(self, user_id: str, payout: dict[str, Any] | None) -> None:
        """계정의 기본 받을 계좌를 바꾼다. 004가 없으면 AccountsNotReady."""
        ...

    def link_member(self, trip_id: str, member_id: str, user_id: str) -> None:
        """일행을 계정에 묶는다. 그 계정이 같은 여행의 다른 일행에 묶여 있었으면 옮긴다."""
        ...

    def user_trips(self, user_id: str, limit: int = 50) -> list[TripState]:
        """내가 주인이거나 내 계정에 묶인 일행이 있는 여행. 최근 만든 순."""
        ...

    def add_notifications(self, items: list[Notification]) -> None:
        """알림을 넣는다."""
        ...

    def notifications(self, user_id: str, limit: int = 50) -> list[Notification]:
        """최근 알림. trip_name을 채운다."""
        ...

    def friends_ready(self) -> bool:
        """006_friends.sql이 적용됐는지."""
        ...

    def friend_ids(self, user_id: str) -> list[str]:
        """내 친구의 계정 id. 006이 없으면 빈 목록."""
        ...

    def add_friend(self, user_id: str, friend_user_id: str) -> None:
        """서로 친구로 등록한다(양쪽 행). 006이 없으면 AccountsNotReady."""
        ...

    def remove_friend(self, user_id: str, friend_user_id: str) -> None:
        """양쪽에서 지운다. 006이 없으면 AccountsNotReady."""
        ...

    def mark_read(self, user_id: str, read_at: datetime) -> None:
        """안 읽은 알림을 모두 읽음으로."""
        ...
