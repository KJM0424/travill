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


class CreateTripRequest(_Request):
    name: str
    start_date: date
    end_date: date
    members: list[str]
    leader: str
    payout: PayoutIn | None = None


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


class TripOut(BaseModel):
    id: str
    name: str
    start_date: date
    end_date: date
    leader_member_id: str
    status: Literal["open", "finalized"]
    is_demo: bool
    payout: PayoutOut | None


class MemberOut(BaseModel):
    id: str
    name: str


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


class TripView(BaseModel):
    role: Literal["admin", "member"]
    trip: TripOut
    members: list[MemberOut]
    expenses: list[ExpenseOut]
    duplicates: list[list[str]]
    balances: list[BalanceOut]
    transfers: list[TransferOut]
    readiness_errors: list[str]


class ErrorBody(BaseModel):
    error_code: str
    message: str
