"""저장된 행 ↔ core.schema.Trip 변환, 정산 계산, TripView 조립, 상태 규칙."""

import hashlib
import hmac
import json
import re
import uuid
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

from pydantic import ValidationError

from app.auth import Role, hash_token, new_token
from app.errors import AppError
from app.repo.base import AccountsNotReady, ExpenseRow, MemberRow, TransferRow, TripRepo, TripRow, TripState
from app.schemas import (
    BalanceOut,
    CreateTripRequest,
    CreateTripResponse,
    ExpenseCreate,
    ExpenseOut,
    ExpensePatch,
    MemberOut,
    MemberPayoutOut,
    PayOut,
    PayoutIn,
    PayoutOut,
    TransferOut,
    TripOut,
    TripView,
)
from core.expense_builder import build_expenses, find_duplicates, sort_expenses
from core.payment_message import ACCOUNT_NUMBER_ERROR, build_message, clean_account_number
from core.recognize_service import RecognitionOutcome
from core.schema import FUND_WALLET, Expense, PayoutInfo, Receipt, Trip
from core.settlement import Transfer, compute_balances, plan_transfers, readiness_errors

DEMO_TRIP_PATH = Path(__file__).resolve().parents[1] / "eval" / "demo_trip.json"
MIN_MEMBERS, MAX_MEMBERS = 2, 12
MAX_EXPENSES = 100
MAX_AMOUNT = 100_000_000
TOSS_ID = re.compile(r"[a-z0-9._-]{2,30}")
MAX_TRIP_NAME, MAX_MEMBER_NAME, MAX_MERCHANT_NAME, MAX_PAYOUT_FIELD = 50, 20, 80, 40
CHECK_INPUT = "입력을 확인해 주세요."
# core가 내는 사유 중 입력이 섞이지 않는 고정 문장. 나머지는 CHECK_INPUT으로 바꾼다.
SAFE_CORE_MESSAGES = {
    "함께한 사람을 1명 이상 적어 주세요.",
    "이름이 비어 있는 사람이 있어요.",
    f"'{FUND_WALLET}'은 이름으로 쓸 수 없어요.",
    "오는 날이 가는 날보다 빨라요.",
}
# readiness_errors의 사유는 가게 이름을 담는다. 409 message에는 뒷부분으로 고른 고정 문장을 쓴다.
SAFE_READINESS = [
    ("결제 건이 없어요.", "결제 건이 없어요."),
    ("금액이 0원이에요.", "금액이 0원인 결제가 있어요."),
    ("함께한 사람이 없어요.", "함께한 사람이 없는 결제가 있어요."),
    ("이 여행에 없는 사람이 있어요", "함께한 사람 중 이 여행에 없는 사람이 있는 결제가 있어요."),
    ("결제한 사람이 이 여행에 없어요.", "결제한 사람이 이 여행에 없는 결제가 있어요."),
]
NOT_READY_FALLBACK = "아직 정산할 수 없어요. 결제 내역을 확인해 주세요."


def _invalid(message: str = CHECK_INPUT) -> AppError:
    return AppError(422, "INVALID_REQUEST", message)


def _new_id() -> str:
    return str(uuid.uuid4())


# ---------- 여행 만들기 ----------


def create_trip(
    repo: TripRepo,
    req: CreateTripRequest,
    owner_user_id: str | None = None,
    allowed_users: set[str] | None = None,
) -> CreateTripResponse:
    """요청을 core 규칙으로 검증하고 여행을 만든다. 토큰 원문은 이 응답으로만 나간다."""
    name = req.name.strip()
    if not name:
        raise _invalid("여행 이름을 적어 주세요.")
    if len(name) > MAX_TRIP_NAME:
        raise _invalid(f"여행 이름은 {MAX_TRIP_NAME}자까지 적을 수 있어요.")
    if not MIN_MEMBERS <= len(req.members) <= MAX_MEMBERS:
        raise _invalid(f"함께한 사람은 {MIN_MEMBERS}명에서 {MAX_MEMBERS}명까지예요.")
    if any(len(m.strip()) > MAX_MEMBER_NAME for m in req.members):
        raise _invalid(f"이름은 {MAX_MEMBER_NAME}자까지 적을 수 있어요.")
    payout = stamp_payout(_clean_payout(req.payout.model_dump() if req.payout else None))
    try:
        trip = Trip(
            name=name,
            members=req.members,
            leader=req.leader,
            mode="prepaid",
            start_date=req.start_date,
            end_date=req.end_date,
        )
    except ValidationError as exc:
        raise _invalid(_safe_core_message(exc)) from None
    linked = trip.leader
    if owner_user_id and req.me is not None:
        # 만든 사람이 총무가 아닐 수도 있다. 고른 일행을 만든 계정에 묶는다.
        linked = req.me.strip()
        if linked not in trip.members:
            raise _invalid()
    member_users = _check_member_users(req, trip, owner_user_id, linked, allowed_users)
    member_payouts = {trip.leader: payout} if payout else {}
    # 계정에 묶는 일행마다, 일행의 계좌로 보낼 수 없으면 계정의 기본 받을 계좌를 복사한다.
    for name, user_id in {**member_users, **({linked: owner_user_id} if owner_user_id else {})}.items():
        if not payout_usable(member_payouts.get(name)):
            default = repo.profile_payout(user_id)
            if payout_usable(default):
                member_payouts[name] = stamp_payout(default)
    return _insert_trip(
        repo,
        trip,
        member_payouts.get(trip.leader),
        is_demo=False,
        owner_user_id=owner_user_id,
        linked_name=linked,
        member_payouts=member_payouts,
        member_users=member_users,
    )


def _check_member_users(
    req: CreateTripRequest, trip: Trip, owner_user_id: str | None, linked: str, allowed: set[str] | None
) -> dict[str, str]:
    """member_users {일행 이름: user_id}. 로그인했을 때만 쓰고, 친구나 함께 갔던 사람만 받는다."""
    if not owner_user_id or not req.member_users:
        return {}
    cleaned = {name.strip(): user_id for name, user_id in req.member_users.items()}
    user_ids = list(cleaned.values())
    if (
        len(cleaned) != len(req.member_users)
        or any(name not in trip.members or name == linked for name in cleaned)
        or len(set(user_ids)) != len(user_ids)
        or any(u == owner_user_id or u not in (allowed or set()) for u in user_ids)
    ):
        raise _invalid()
    return cleaned


def create_demo_trip(repo: TripRepo) -> CreateTripResponse:
    """eval/demo_trip.json을 선결제형 예시 여행으로 복사한다."""
    trip = load_demo_trip()
    payout_info = trip.payout.get(trip.leader)
    payout = payout_info.model_dump(include={"bank", "account_number", "account_holder"}) if payout_info else None
    return _insert_trip(repo, trip, payout, is_demo=True)


@lru_cache
def load_demo_trip() -> Trip:
    """예시 여행 파일을 읽는다. 회비형이면 총무가 낸 선결제형으로 바꾼다."""
    data = json.loads(DEMO_TRIP_PATH.read_text(encoding="utf-8"))
    return to_prepaid(Trip.model_validate(data))


def to_prepaid(trip: Trip) -> Trip:
    """회비 지갑이 낸 결제는 총무가 낸 것으로 바꾸고, 일행에 없는 사람이 낀 결제는 버린다."""
    members = set(trip.members)
    expenses = []
    for expense in trip.expenses:
        payer = trip.leader if expense.payer == FUND_WALLET else expense.payer
        participants = [p for p in expense.participants if p in members]
        if payer not in members or not participants:
            continue
        expenses.append(expense.model_copy(update={"payer": payer, "participants": participants}))
    return trip.model_copy(update={"mode": "prepaid", "fund_per_person": 0, "expenses": expenses})


def _insert_trip(
    repo: TripRepo,
    trip: Trip,
    payout: dict[str, Any] | None,
    *,
    is_demo: bool,
    owner_user_id: str | None = None,
    linked_name: str | None = None,
    member_payouts: dict[str, dict[str, Any]] | None = None,
    member_users: dict[str, str] | None = None,
) -> CreateTripResponse:
    trip_id = _new_id()
    # trip.payout은 늘 총무 일행의 payout과 같다.
    payouts = {**(member_payouts or {}), **({trip.leader: payout} if payout else {})}
    members = [MemberRow(_new_id(), trip_id, n, i, payout=payouts.get(n)) for i, n in enumerate(trip.members)]
    ids = {m.name: m.id for m in members}
    if owner_user_id:
        # 주인으로 기록하고 만든 사람의 일행(없으면 총무 일행)을 그 계정에 묶는다.
        members[trip.members.index(linked_name or trip.leader)].user_id = owner_user_id
    for name, user_id in (member_users or {}).items():
        members[trip.members.index(name)].user_id = user_id
    admin_token, share_token = new_token(), new_token()
    repo.create_trip(
        TripRow(
            id=trip_id,
            name=trip.name,
            start_date=trip.start_date.isoformat(),
            end_date=trip.end_date.isoformat(),
            leader_member_id=ids[trip.leader],
            payout=payout,
            status="open",
            admin_token_hash=hash_token(admin_token),
            share_token_hash=hash_token(share_token),
            is_demo=is_demo,
            owner_user_id=owner_user_id,
        ),
        members,
    )
    if trip.expenses:
        repo.add_expenses(
            [
                ExpenseRow(
                    id=_new_id(),
                    trip_id=trip_id,
                    source=e.source,
                    merchant_name=e.merchant_name,
                    merchant_address=e.merchant_address,
                    paid_at=e.paid_at,
                    time_known=e.time_known,
                    amount=e.amount,
                    category=e.category,
                    payer_member_id=ids[e.payer],
                    excluded=e.excluded,
                    image_hash=None,
                    warnings=list(e.warnings),
                    participant_ids=[ids[p] for p in e.participants],
                )
                for e in trip.expenses
            ]
        )
    return CreateTripResponse(trip_id=trip_id, admin_token=admin_token, share_token=share_token)


def _clean_payout(payout: dict[str, Any] | None) -> dict[str, Any] | None:
    if payout is None:
        return None
    cleaned = {k: (v.strip() or None) if isinstance(v, str) else None for k, v in payout.items()}
    if any(v and len(v) > MAX_PAYOUT_FIELD for v in cleaned.values()):
        raise _invalid(f"계좌 정보는 {MAX_PAYOUT_FIELD}자까지 적을 수 있어요.")
    if cleaned.get("toss_id"):
        cleaned["toss_id"] = clean_toss_id(cleaned["toss_id"])
    if cleaned.get("account_number"):
        try:
            cleaned["account_number"] = clean_account_number(cleaned["account_number"])
        except ValueError:
            raise _invalid(ACCOUNT_NUMBER_ERROR) from None
        # 계좌번호만 있으면 친구가 보낼 곳을 알 수 없다(복사되는 글에 은행이 빠진다).
        if not cleaned.get("bank") or not cleaned.get("account_holder"):
            raise _invalid("계좌번호를 적었다면 은행과 예금주도 적어 주세요.")
    return cleaned if any(cleaned.values()) else None


def payout_usable(payout: dict[str, Any] | None) -> bool:
    """보낼 수 있는 받을 계좌인지: 은행과 계좌번호가 모두 있거나 토스 아이디가 있다."""
    if not payout:
        return False
    return bool((payout.get("bank") and payout.get("account_number")) or payout.get("toss_id"))


def clean_toss_id(value: str) -> str:
    """토스 아이디. 맨 앞의 @, toss.me/, https://toss.me/를 떼고 소문자로 바꾼다."""
    value = value.strip()
    for prefix in ("https://toss.me/", "http://toss.me/", "toss.me/", "@"):
        if value.lower().startswith(prefix):
            value = value[len(prefix) :]
            break
    value = value.strip().lower()
    if not TOSS_ID.fullmatch(value):
        raise _invalid("토스 아이디를 확인해 주세요.")
    return value


def toss_me_url(payout: dict[str, Any] | None) -> str | None:
    """토스 아이디 주소. 카카오톡 메시지 안에서도 눌리는 https 주소다."""
    toss_id = (payout or {}).get("toss_id")
    return f"https://toss.me/{toss_id}" if toss_id else None


def update_payout(repo: TripRepo, state: TripState, req: PayoutIn, user_id: str | None = None) -> None:
    """총무 일행의 받을 계좌를 바꾼다(trip.payout과 같다). 확정된 여행에서도 된다(금액과 무관하다)."""
    set_member_payout(repo, state, state.trip.leader_member_id, req, user_id)


def set_member_payout(
    repo: TripRepo,
    state: TripState,
    member_id: str,
    req: PayoutIn,
    user_id: str | None = None,
    role: Role = "admin",
) -> None:
    """일행의 받을 계좌를 통째로 바꾼다. 빈 본문이면 지운다.

    계정에 묶인 일행의 계좌는 그 계정 본인과 총무만 바꿀 수 있다(남의 계좌로 돈이 가지 않게).
    로그인한 사람이 자기 일행의 계좌를 저장하면 계정의 기본 계좌가 비어 있을 때 거기에도 저장한다.
    """
    member = next((m for m in state.members if m.id == member_id), None)
    if member is None:
        raise AppError(404, "MEMBER_NOT_FOUND", "이 여행에 없는 사람이에요.")
    if member.user_id and role != "admin" and member.user_id != user_id:
        raise AppError(403, "PAYOUT_LOCKED", "본인만 바꿀 수 있어요.")
    payout = stamp_payout(_clean_payout(req.model_dump()))
    is_leader = member_id == state.trip.leader_member_id
    repo.set_member_payout(state.trip.id, member_id, payout, is_leader)
    member.payout = payout
    if is_leader:
        state.trip.payout = payout
    if payout_usable(payout) and user_id and member.user_id == user_id and not payout_usable(repo.profile_payout(user_id)):
        try:
            repo.set_profile_payout(user_id, payout)
        except AccountsNotReady:
            pass


def stamp_payout(payout: dict[str, Any] | None) -> dict[str, Any] | None:
    """저장할 때의 시각(UTC ISO)을 payout 안에 넣는다. 화면이 '계좌가 바뀜'을 보이는 데 쓴다."""
    if not payout:
        return payout
    return {**payout, "updated_at": datetime.now(UTC).replace(microsecond=0).isoformat()}


def member_payout(state: TripState, member: MemberRow) -> dict[str, Any] | None:
    """일행의 받을 계좌. 004 전에 만든 여행의 총무 일행은 trip.payout을 쓴다."""
    if member.payout:
        return member.payout
    return state.trip.payout if member.id == state.trip.leader_member_id else None


def pay_info(payout: dict[str, Any] | None, amount: int) -> PayOut | None:
    """송금 한 건에 바로 쓰는 계좌, 토스 주소, 복사할 글."""
    if not payout:
        return None
    digits = "".join(c for c in (payout.get("account_number") or "") if c.isdigit()) or None
    bank = payout.get("bank")
    # 검사 전에 저장된 계좌는 은행이 빠져 있을 수 있다. 그래도 계좌번호는 복사되게 한다.
    copy_text = " ".join(part for part in (bank if digits else None, digits, f"{amount}원") if part)
    return PayOut(
        bank=bank,
        account_number=digits,
        account_holder=payout.get("account_holder"),
        toss_me=toss_me_url(payout),
        copy_text=copy_text,
        updated_at=payout.get("updated_at"),
    )


def clean_payout(payout: dict[str, Any] | None) -> dict[str, Any] | None:
    """받을 계좌 검사와 정리(여행 만들기와 같은 규칙). 비어 있으면 None."""
    return _clean_payout(payout)


def _safe_core_message(exc: ValidationError) -> str:
    for error in exc.errors():
        message = str(error.get("ctx", {}).get("error", ""))
        if message in SAFE_CORE_MESSAGES:
            return message
    return CHECK_INPUT


# ---------- 조회 ----------


def to_core_trip(state: TripState) -> Trip:
    """저장된 행을 core.schema.Trip으로 바꾼다. 결제의 expense_id는 행 id다."""
    names = {m.id: m.name for m in state.members}
    leader = names[state.trip.leader_member_id]
    # 받는 사람마다의 계좌. core의 송금 메시지가 토스 주소를 한 줄로 넣도록 toss_link에 토스 아이디 주소를 준다.
    payout = {}
    for member in state.members:
        found = member_payout(state, member)
        if found:
            payout[member.name] = PayoutInfo(**found, toss_link=toss_me_url(found))
    return Trip.model_construct(
        name=state.trip.name,
        members=[m.name for m in state.members],
        leader=leader,
        mode="prepaid",
        fund_per_person=0,
        start_date=datetime.fromisoformat(state.trip.start_date).date(),
        end_date=datetime.fromisoformat(state.trip.end_date).date(),
        payout=payout,
        expenses=[
            Expense(
                expense_id=e.id,
                source=e.source,
                merchant_name=e.merchant_name,
                merchant_address=e.merchant_address,
                paid_at=e.paid_at,
                time_known=e.time_known,
                amount=e.amount,
                category=e.category,
                payer=names[e.payer_member_id],
                participants=[names[p] for p in e.participant_ids if p in names],
                excluded=e.excluded,
                image_hash=e.image_hash,
                warnings=e.warnings,
            )
            for e in state.expenses
        ],
    )


def build_view(state: TripState, role: Role, my_member_id: str | None = None) -> TripView:
    """TripView를 조립한다. open이면 송금은 미리 보기이고 id가 없다."""
    state.members.sort(key=lambda m: m.position)
    position = {m.id: m.position for m in state.members}
    ids = {m.name: m.id for m in state.members}
    trip = to_core_trip(state)
    rows = {e.id: e for e in state.expenses}

    # 참여자가 없는 결제는 나눌 수 없다. 준비 사유에는 남기고 계산에서만 뺀다.
    countable = trip.model_copy(update={"expenses": [e for e in trip.expenses if e.participants]})
    balances = compute_balances(countable)
    if state.trip.status == "finalized":
        transfers = [
            (t.id, t.from_member_id, t.to_member_id, t.amount, t.sent_at) for t in state.transfers
        ]
    else:
        transfers = [
            (None, ids[t.sender], ids[t.receiver], t.amount, None) for t in plan_transfers(balances)
        ]
    names = {m.id: m.name for m in state.members}
    payouts = {m.id: member_payout(state, m) for m in state.members}

    return TripView(
        role=role,
        trip=TripOut(
            id=state.trip.id,
            name=state.trip.name,
            start_date=trip.start_date,
            end_date=trip.end_date,
            leader_member_id=state.trip.leader_member_id,
            status=state.trip.status,
            is_demo=state.trip.is_demo,
            payout=PayoutOut(**state.trip.payout) if state.trip.payout else None,
            owned=state.trip.owner_user_id is not None,
        ),
        members=[
            MemberOut(
                id=m.id,
                name=m.name,
                linked=m.user_id is not None,
                payout=MemberPayoutOut(**p) if (p := member_payout(state, m)) else None,
            )
            for m in state.members
        ],
        my_member_id=my_member_id,
        expenses=[
            ExpenseOut(
                id=e.expense_id,
                source=e.source,
                merchant_name=e.merchant_name,
                merchant_address=e.merchant_address,
                paid_at=e.paid_at,
                time_known=e.time_known,
                amount=e.amount,
                category=e.category,
                payer_member_id=rows[e.expense_id].payer_member_id,
                participant_ids=sorted(
                    (p for p in rows[e.expense_id].participant_ids if p in position),
                    key=position.__getitem__,
                ),
                excluded=e.excluded,
                warnings=e.warnings,
            )
            for e in sort_expenses(trip.expenses)
        ],
        duplicates=[
            list(pair) for pair in find_duplicates([e for e in trip.expenses if not e.excluded])
        ],
        balances=[
            BalanceOut(member_id=ids[b.name], paid=b.paid, owed=b.owed, diff=b.net)
            for b in balances
        ],
        transfers=[
            TransferOut(
                id=tid,
                from_member_id=sender,
                to_member_id=receiver,
                amount=amount,
                sent_at=sent_at,
                message=_message(trip, names, sender, receiver, amount),
                pay_links={
                    "toss": toss_link(state, receiver, amount),
                    "toss_me": toss_me_url(payouts.get(receiver)),
                },
                pay=pay_info(payouts.get(receiver), amount),
            )
            for tid, sender, receiver, amount, sent_at in transfers
        ],
        readiness_errors=readiness_errors(trip),
    )


def toss_link(state: TripState, receiver_id: str, amount: int) -> str | None:
    """받는 사람의 계좌가 있을 때 토스 송금 화면 주소.

    이 주소 형식은 공식 문서로 확인하지 못했다(docs/design-accounts.md 4장).
    """
    receiver = next((m for m in state.members if m.id == receiver_id), None)
    payout = (member_payout(state, receiver) if receiver else None) or {}
    if not payout.get("bank") or not payout.get("account_number"):
        return None
    digits = "".join(c for c in payout["account_number"] if c.isdigit())
    if not digits:
        return None
    query = urlencode({"amount": amount, "bank": payout["bank"], "accountNo": digits, "origin": "qr"})
    return f"supertoss://send?{query}"


def _message(trip: Trip, names: dict[str, str], sender: str, receiver: str, amount: int) -> str:
    return build_message(Transfer(names[sender], names[receiver], amount), trip)


# ---------- 상태 규칙 ----------


def _ensure_open(state: TripState) -> None:
    if state.trip.status == "finalized":
        raise AppError(409, "TRIP_FINALIZED", "정산을 확정해서 바꿀 수 없어요. 확정을 취소한 뒤 고쳐 주세요.")


def _ensure_room(state: TripState) -> None:
    if len(state.expenses) >= MAX_EXPENSES:
        raise AppError(409, "TOO_MANY_EXPENSES", f"결제는 여행당 {MAX_EXPENSES}건까지 넣을 수 있어요.")


def _find_expense(state: TripState, expense_id: str) -> ExpenseRow:
    for expense in state.expenses:
        if expense.id == expense_id:
            return expense
    raise AppError(404, "EXPENSE_NOT_FOUND", "결제를 찾을 수 없어요.")


def _member_ids(state: TripState) -> list[str]:
    return [m.id for m in sorted(state.members, key=lambda m: m.position)]


# ---------- 결제 ----------


def check_can_upload(state: TripState) -> None:
    """사진을 올릴 수 있는지. 인식 비용이 들기 전에 부른다."""
    if state.trip.is_demo:
        raise AppError(403, "DEMO_READ_ONLY_UPLOAD", "예시 여행에는 사진을 올릴 수 없어요. 직접 추가는 할 수 있어요.")
    _ensure_open(state)
    _ensure_room(state)


def _add_row(repo: TripRepo, state: TripState, row: ExpenseRow) -> None:
    # 쓰기와 같은 변경을 읽어 둔 행에도 반영한다. 응답을 만들려고 다시 읽지 않는다.
    repo.add_expenses([row])
    state.expenses.append(row)


def add_receipt_expense(repo: TripRepo, state: TripState, receipt: Receipt, raw: bytes, hmac_key: str) -> None:
    """인식 결과로 결제를 만든다. 결제한 사람은 총무, 참여는 전원."""
    digest = hmac.new(hmac_key.encode(), raw, hashlib.sha256).hexdigest() if hmac_key else ""
    trip = to_core_trip(state)
    outcome = RecognitionOutcome("upload", digest, receipt, None, 0.0)
    expenses, _ = build_expenses([outcome], trip)
    if not expenses:
        if receipt.doc_type == "not_receipt":
            raise AppError(422, "NOT_RECEIPT", "영수증이 아닌 것 같아요. 다른 사진을 올려 주세요.")
        raise AppError(422, "FOREIGN_CURRENCY", "원화가 아닌 결제는 아직 넣을 수 없어요.")
    expense = expenses[0]
    _add_row(
        repo,
        state,
        ExpenseRow(
            id=_new_id(),
            trip_id=state.trip.id,
            source="ai",
            merchant_name=expense.merchant_name[:MAX_MERCHANT_NAME],
            merchant_address=expense.merchant_address,
            paid_at=expense.paid_at,
            time_known=expense.time_known,
            amount=expense.amount,
            category=expense.category,
            payer_member_id=state.trip.leader_member_id,
            excluded=False,
            image_hash=digest or None,
            warnings=expense.warnings,
            participant_ids=_member_ids(state),
        ),
    )


def add_expense(repo: TripRepo, state: TripState, req: ExpenseCreate) -> None:
    """결제를 직접 추가한다. 참여자를 생략하면 전원."""
    _ensure_open(state)
    _ensure_room(state)
    members = _member_ids(state)
    if req.participant_ids is None:
        participants = members
    else:
        participants = _check_participants(members, req.participant_ids)
        if not participants:
            raise _invalid("함께한 사람을 1명 이상 골라 주세요.")
    _check_payer(members, req.payer_member_id)
    paid_at = _naive(req.paid_at)
    _add_row(
        repo,
        state,
        ExpenseRow(
            id=_new_id(),
            trip_id=state.trip.id,
            source="manual",
            merchant_name=_merchant(req.merchant_name),
            merchant_address=None,
            paid_at=paid_at,
            time_known=_time_known(paid_at, req.time_known),
            amount=_amount(req.amount),
            category=req.category,
            payer_member_id=req.payer_member_id,
            excluded=False,
            image_hash=None,
            warnings=[],
            participant_ids=participants,
        ),
    )


def update_expense(repo: TripRepo, state: TripState, expense_id: str, req: ExpensePatch) -> None:
    """준 필드만 바꾼다."""
    _ensure_open(state)
    current = _find_expense(state, expense_id)
    members = _member_ids(state)
    given = req.model_fields_set
    fields: dict[str, Any] = {}
    for key in ("merchant_name", "amount", "time_known", "category", "payer_member_id", "excluded"):
        if key in given and getattr(req, key) is None:
            raise _invalid()
    if "merchant_name" in given:
        fields["merchant_name"] = _merchant(req.merchant_name or "")
    if "amount" in given:
        fields["amount"] = _amount(req.amount or 0)
    if "category" in given:
        fields["category"] = req.category
    if "excluded" in given:
        fields["excluded"] = req.excluded
    if "payer_member_id" in given:
        _check_payer(members, req.payer_member_id or "")
        fields["payer_member_id"] = req.payer_member_id
    if "paid_at" in given:
        fields["paid_at"] = _naive(req.paid_at)
    if "paid_at" in given or "time_known" in given:
        paid_at = fields.get("paid_at", current.paid_at)
        fields["time_known"] = _time_known(paid_at, req.time_known if "time_known" in given else None)
    participants = None
    if "participant_ids" in given:
        if req.participant_ids is None:
            raise _invalid()
        participants = _check_participants(members, req.participant_ids)
        if not participants:
            raise _last_participant()
    repo.update_expense(state.trip.id, expense_id, fields, participants)
    for key, value in fields.items():
        setattr(current, key, value)
    if participants is not None:
        current.participant_ids = participants


def delete_expense(repo: TripRepo, state: TripState, expense_id: str) -> None:
    """결제를 지운다."""
    _ensure_open(state)
    expense = _find_expense(state, expense_id)
    repo.delete_expense(state.trip.id, expense_id)
    state.expenses.remove(expense)


def set_participant(repo: TripRepo, state: TripState, expense_id: str, member_id: str, joined: bool) -> None:
    """한 사람의 참여를 표시한다. 마지막 참여자는 뺄 수 없다."""
    _ensure_open(state)
    expense = _find_expense(state, expense_id)
    if member_id not in _member_ids(state):
        raise AppError(404, "MEMBER_NOT_FOUND", "이 여행에 없는 사람이에요.")
    if not joined and expense.participant_ids == [member_id]:
        raise _last_participant()
    if joined == (member_id in expense.participant_ids):
        return
    repo.set_participant(expense_id, member_id, joined)
    others = [i for i in expense.participant_ids if i != member_id]
    expense.participant_ids = [*others, member_id] if joined else others


def _last_participant() -> AppError:
    return AppError(409, "LAST_PARTICIPANT", "결제에는 함께한 사람이 1명 이상 있어야 해요.")


def _check_participants(members: list[str], ids: list[str]) -> list[str]:
    if any(i not in members for i in ids):
        raise _invalid("함께한 사람 중 이 여행에 없는 사람이 있어요.")
    return [m for m in members if m in ids]


def _check_payer(members: list[str], payer: str) -> None:
    if payer not in members:
        raise _invalid("결제한 사람이 이 여행에 없어요.")


def _merchant(name: str) -> str:
    name = name.strip()
    if not name:
        raise _invalid("가게 이름을 적어 주세요.")
    if len(name) > MAX_MERCHANT_NAME:
        raise _invalid(f"가게 이름은 {MAX_MERCHANT_NAME}자까지 적을 수 있어요.")
    return name


def _amount(amount: int) -> int:
    if not 0 <= amount <= MAX_AMOUNT:
        raise _invalid("금액은 0원에서 1억 원 사이로 적어 주세요.")
    return amount


def _naive(value: datetime | None) -> datetime | None:
    # 영수증에 적힌 현지 시각만 다룬다. 시간대가 붙어 오면 떼고 초 아래는 버린다.
    return value.replace(tzinfo=None, microsecond=0) if value else None


def _time_known(paid_at: datetime | None, given: bool | None) -> bool:
    if paid_at is None:
        return False
    return True if given is None else given


# ---------- 확정과 송금 ----------


def finalize(repo: TripRepo, state: TripState) -> None:
    """준비가 됐으면 지금 내역으로 송금을 만들어 저장하고 확정한다."""
    _ensure_open(state)
    trip = to_core_trip(state)
    errors = readiness_errors(trip)
    if errors:
        raise AppError(409, "NOT_READY", _safe_readiness(errors[0]))
    ids = {m.name: m.id for m in state.members}
    rows = [
        TransferRow(_new_id(), state.trip.id, ids[t.sender], ids[t.receiver], t.amount)
        for t in plan_transfers(compute_balances(trip))
    ]
    repo.finalize(state.trip.id, rows)
    state.transfers, state.trip.status = rows, "finalized"


def reopen(repo: TripRepo, state: TripState) -> None:
    """확정을 취소한다. 송금 표시도 지워진다."""
    if state.trip.status != "finalized":
        raise _not_finalized()
    repo.reopen(state.trip.id)
    state.transfers, state.trip.status = [], "open"


def set_sent(repo: TripRepo, state: TripState, transfer_id: str, sent: bool) -> None:
    """송금 완료를 표시하거나 지운다."""
    if state.trip.status != "finalized":
        raise _not_finalized()
    transfer = next((t for t in state.transfers if t.id == transfer_id), None)
    if transfer is None:
        raise AppError(404, "TRANSFER_NOT_FOUND", "송금 내역을 찾을 수 없어요.")
    if sent and transfer.sent_at is not None:
        return
    transfer.sent_at = datetime.now(UTC).replace(microsecond=0) if sent else None
    repo.set_sent(state.trip.id, transfer_id, transfer.sent_at)


def rotate_share_token(repo: TripRepo, state: TripState) -> str:
    """친구 토큰을 새로 만든다. 예전 친구 링크는 바로 404가 된다. 원문은 이 반환값으로만 나간다."""
    token = new_token()
    repo.set_share_token_hash(state.trip.id, hash_token(token))
    return token


def _not_finalized() -> AppError:
    return AppError(409, "NOT_FINALIZED", "아직 정산을 확정하지 않았어요.")


def _safe_readiness(reason: str) -> str:
    for suffix, message in SAFE_READINESS:
        if suffix in reason:
            return message
    return NOT_READY_FALLBACK
