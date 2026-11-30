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


@dataclass
class MemberRow:
    id: str
    trip_id: str
    name: str
    position: int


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

    def set_share_token_hash(self, trip_id: str, share_token_hash: str) -> None:
        """친구 토큰의 해시를 바꾼다. 예전 친구 링크는 바로 쓸 수 없게 된다."""
        ...
