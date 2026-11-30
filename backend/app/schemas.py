"""요청·응답 모델 (docs/design.md 7장)."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict

from core.schema import Category


class _Request(BaseModel):
    model_config = ConfigDict(extra="ignore")


class PayoutIn(_Request):
    bank: str | None = None
    account_number: str | None = None
    account_holder: str | None = None
    toss_id: str | None = None


class CreateTripRequest(_Request):
    name: str
    start_date: date
    end_date: date
    members: list[str]
    leader: str
    payout: PayoutIn | None = None
    me: str | None = None
    member_users: dict[str, str] | None = None


class CreateTripResponse(BaseModel):
    trip_id: str
    admin_token: str
    share_token: str


class ShareTokenResponse(BaseModel):
    share_token: str


class ExpenseCreate(_Request):
    merchant_name: str
    amount: int
    paid_at: datetime | None = None
    time_known: bool | None = None
    category: Category = "etc"
    payer_member_id: str
    participant_ids: list[str] | None = None


class ExpensePatch(_Request):
    merchant_name: str | None = None
    amount: int | None = None
    paid_at: datetime | None = None
    time_known: bool | None = None
    category: Category | None = None
    payer_member_id: str | None = None
    participant_ids: list[str] | None = None
    excluded: bool | None = None


class JoinedBody(_Request):
    joined: bool


class SentBody(_Request):
    sent: bool


class PayoutOut(BaseModel):
    bank: str | None = None
    account_number: str | None = None
    account_holder: str | None = None
    toss_id: str | None = None


class MemberPayoutOut(PayoutOut):
    """일행의 받을 계좌. updated_at은 저장한 시각(UTC ISO), 예전 값이면 null."""

    updated_at: str | None = None


class TripOut(BaseModel):
    id: str
    name: str
    start_date: date
    end_date: date
    leader_member_id: str
    status: Literal["open", "finalized"]
    is_demo: bool
    payout: PayoutOut | None
    owned: bool = False


class MemberOut(BaseModel):
    id: str
    name: str
    linked: bool = False
    payout: "MemberPayoutOut | None" = None


class PayOut(BaseModel):
    """받는 사람에게 바로 보내는 데 필요한 것. account_number는 숫자만."""

    bank: str | None
    account_number: str | None
    account_holder: str | None
    toss_me: str | None
    copy_text: str
    updated_at: str | None = None


class ExpenseOut(BaseModel):
    id: str
    source: Literal["ai", "manual"]
    merchant_name: str
    merchant_address: str | None
    paid_at: datetime | None
    time_known: bool
    amount: int
    category: Category
    payer_member_id: str
    participant_ids: list[str]
    excluded: bool
    warnings: list[str]


class BalanceOut(BaseModel):
    member_id: str
    paid: int
    owed: int
    diff: int


class TransferOut(BaseModel):
    id: str | None
    from_member_id: str
    to_member_id: str
    amount: int
    sent_at: datetime | None
    message: str
    pay_links: dict[str, str | None] = {"toss": None, "toss_me": None}
    pay: PayOut | None = None


class TripView(BaseModel):
    role: Literal["admin", "member"]
    trip: TripOut
    members: list[MemberOut]
    expenses: list[ExpenseOut]
    duplicates: list[list[str]]
    balances: list[BalanceOut]
    transfers: list[TransferOut]
    readiness_errors: list[str]
    my_member_id: str | None = None


class ErrorBody(BaseModel):
    error_code: str
    message: str


# ---------- 계정 (docs/design-accounts.md) ----------


class SignupRequest(_Request):
    email: str
    password: str
    display_name: str


class LoginRequest(_Request):
    email: str
    password: str


class RefreshRequest(_Request):
    refresh_token: str


class UserOut(BaseModel):
    id: str
    email: str
    display_name: str
    payout: PayoutOut | None = None


class SessionOut(BaseModel):
    access_token: str
    refresh_token: str
    expires_in: int
    user: UserOut


class MyTrip(BaseModel):
    trip_id: str
    name: str
    start_date: date
    end_date: date
    status: Literal["open", "finalized"]
    role: Literal["admin", "member"]
    member_id: str | None
    member_name: str | None
    diff: int
    pending_transfers: int


class MeOut(BaseModel):
    user: UserOut
    unread: int
    trips: list[MyTrip]


class ClaimRequest(_Request):
    member_id: str | None = None


class InviteRequest(_Request):
    member_id: str
    email: str | None = None
    user_id: str | None = None


class ContactOut(BaseModel):
    user_id: str
    display_name: str
    email_hint: str


class NotificationOut(BaseModel):
    id: str
    kind: str
    trip_id: str | None
    trip_name: str | None
    message: str
    created_at: datetime
    read: bool


MemberOut.model_rebuild()


class FriendOut(BaseModel):
    user_id: str
    display_name: str
    email_hint: str
    has_payout: bool


class FriendRequest(_Request):
    email: str
