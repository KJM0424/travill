"""Supabase REST(PostgREST) 저장소. service role 키로 부른다."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any

import httpx

from app.repo.base import ExpenseRow, MemberRow, TransferRow, TripRow, TripState

TRIP_SELECT = (
    "id,name,start_date,end_date,leader_member_id,payout,status,"
    "admin_token_hash,share_token_hash,is_demo,"
    "members(id,trip_id,name,position),"
    "expenses(id,trip_id,source,merchant_name,merchant_address,paid_at,time_known,amount,"
    "category,payer_member_id,excluded,image_hash,warnings,expense_participants(member_id)),"
    "transfers(id,trip_id,from_member_id,to_member_id,amount,sent_at)"
)


class RepoError(Exception):
    """저장소 호출 실패. 메시지에는 상태 코드와 경로만 담는다."""

    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class SupabaseRepo:
    def __init__(
        self,
        url: str,
        service_key: str,
        *,
        timeout_s: float = 10,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._client = httpx.Client(
            base_url=f"{url.rstrip('/')}/rest/v1",
            headers={"apikey": service_key, "Authorization": f"Bearer {service_key}"},
            timeout=timeout_s,
            transport=transport,
        )
        # 서로 기다릴 필요가 없는 호출을 동시에 보낼 때 쓴다.
        self._pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="supabase")

    def _call(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, str] | None = None,
        json: Any = None,
        prefer: str = "return=minimal",
    ) -> Any:
        try:
            response = self._client.request(
                method, path, params=params, json=json, headers={"Prefer": prefer} if prefer else None
            )
        except httpx.HTTPError as exc:
            raise RepoError(f"{type(exc).__name__} {method} {path}") from None
        if response.status_code >= 300:
            # 본문에는 입력 값이 실릴 수 있어 남기지 않는다.
            raise RepoError(f"{response.status_code} {method} {path}", response.status_code)
        return response.json() if response.content else None

    def create_trip(self, trip: TripRow, members: list[MemberRow]) -> None:
        """여행과 사람을 만든다. 사람 넣기가 실패하면 여행도 지운다."""
        self._call("POST", "/trips", json=_trip_json(trip))
        try:
            self._call("POST", "/members", json=[_member_json(m) for m in members])
        except RepoError:
            self._try_delete("/trips", {"id": f"eq.{trip.id}"})
            raise

    def get_state(self, trip_id: str) -> TripState | None:
        """한 번의 요청으로 여행과 딸린 행을 모두 읽는다."""
        rows = self._call(
            "GET", "/trips", params={"id": f"eq.{trip_id}", "select": TRIP_SELECT}, prefer=""
        )
        if not rows:
            return None
        return _state(rows[0])

    def add_expenses(self, expenses: list[ExpenseRow]) -> None:
        """결제와 참여자를 SQL 함수 add_expenses로 한 번에 넣는다. 함수가 아직 없으면 두 번에 나눠 넣는다."""
        rows = [{**_expense_json(e), "participant_ids": e.participant_ids} for e in expenses]
        try:
            self._call("POST", "/rpc/add_expenses", json={"rows": rows})
        except RepoError as exc:
            if exc.status_code != 404:
                raise
            self._add_expenses_in_two_calls(expenses)

    def _add_expenses_in_two_calls(self, expenses: list[ExpenseRow]) -> None:
        self._call("POST", "/expenses", json=[_expense_json(e) for e in expenses])
        links = [{"expense_id": e.id, "member_id": m} for e in expenses for m in e.participant_ids]
        try:
            self._call("POST", "/expense_participants", json=links)
        except RepoError:
            ids = ",".join(e.id for e in expenses)
            self._try_delete("/expenses", {"id": f"in.({ids})"})
            raise

    def update_expense(
        self, trip_id: str, expense_id: str, fields: dict[str, Any], participant_ids: list[str] | None
    ) -> None:
        """결제의 준 열만 바꾼다. 참여자는 지우고 다시 넣는다."""
        target = {"id": f"eq.{expense_id}", "trip_id": f"eq.{trip_id}"}
        # 결제 열 고치기와 참여자 바꾸기는 서로 기다릴 필요가 없어 동시에 보낸다.
        patch = (
            self._pool.submit(self._call, "PATCH", "/expenses", params=target, json=_encode(fields))
            if fields
            else None
        )
        try:
            if participant_ids is not None:
                self._call("DELETE", "/expense_participants", params={"expense_id": f"eq.{expense_id}"})
                self._call(
                    "POST",
                    "/expense_participants",
                    json=[{"expense_id": expense_id, "member_id": m} for m in participant_ids],
                )
        finally:
            if patch is not None:
                patch.result()

    def delete_expense(self, trip_id: str, expense_id: str) -> None:
        """결제를 지운다. 참여자는 외래 키로 함께 지워진다."""
        self._call("DELETE", "/expenses", params={"id": f"eq.{expense_id}", "trip_id": f"eq.{trip_id}"})

    def set_participant(self, expense_id: str, member_id: str, joined: bool) -> None:
        """참여자 한 명을 넣거나 뺀다."""
        if joined:
            self._call(
                "POST",
                "/expense_participants",
                json={"expense_id": expense_id, "member_id": member_id},
                prefer="resolution=ignore-duplicates,return=minimal",
            )
        else:
            self._call(
                "DELETE",
                "/expense_participants",
                params={"expense_id": f"eq.{expense_id}", "member_id": f"eq.{member_id}"},
            )

    def finalize(self, trip_id: str, transfers: list[TransferRow]) -> None:
        """SQL 함수 finalize_trip으로 송금 행 교체와 확정을 한 번에 한다."""
        rows = [
            {
                "id": t.id,
                "from_member_id": t.from_member_id,
                "to_member_id": t.to_member_id,
                "amount": t.amount,
            }
            for t in transfers
        ]
        self._call("POST", "/rpc/finalize_trip", json={"trip_id": trip_id, "rows": rows})

    def reopen(self, trip_id: str) -> None:
        """SQL 함수 reopen_trip으로 송금 행 삭제와 확정 취소를 한 번에 한다."""
        self._call("POST", "/rpc/reopen_trip", json={"trip_id": trip_id})

    def set_sent(self, trip_id: str, transfer_id: str, sent_at: datetime | None) -> None:
        """송금 완료 시각을 적거나 지운다."""
        self._call(
            "PATCH",
            "/transfers",
            params={"id": f"eq.{transfer_id}", "trip_id": f"eq.{trip_id}"},
            json={"sent_at": sent_at.isoformat() if sent_at else None},
        )

    def set_share_token_hash(self, trip_id: str, share_token_hash: str) -> None:
        """친구 토큰의 해시를 바꾼다."""
        self._call("PATCH", "/trips", params={"id": f"eq.{trip_id}"}, json={"share_token_hash": share_token_hash})

    def warm(self) -> None:
        """시작할 때 연결(DNS, TLS)을 미리 열어 둔다. 실패해도 넘어간다."""
        try:
            self._call("GET", "/trips", params={"select": "id", "limit": "1"}, prefer="")
        except RepoError:
            pass

    def _try_delete(self, path: str, params: dict[str, str]) -> None:
        try:
            self._call("DELETE", path, params=params)
        except RepoError:
            pass


def _encode(fields: dict[str, Any]) -> dict[str, Any]:
    return {k: v.isoformat() if isinstance(v, datetime) else v for k, v in fields.items()}


def _trip_json(trip: TripRow) -> dict[str, Any]:
    return {
        "id": trip.id,
        "name": trip.name,
        "start_date": trip.start_date,
        "end_date": trip.end_date,
        "leader_member_id": trip.leader_member_id,
        "payout": trip.payout,
        "status": trip.status,
        "admin_token_hash": trip.admin_token_hash,
        "share_token_hash": trip.share_token_hash,
        "is_demo": trip.is_demo,
    }


def _member_json(member: MemberRow) -> dict[str, Any]:
    return {"id": member.id, "trip_id": member.trip_id, "name": member.name, "position": member.position}


def _expense_json(e: ExpenseRow) -> dict[str, Any]:
    return {
        "id": e.id,
        "trip_id": e.trip_id,
        "source": e.source,
        "merchant_name": e.merchant_name,
        "merchant_address": e.merchant_address,
        "paid_at": e.paid_at.isoformat() if e.paid_at else None,
        "time_known": e.time_known,
        "amount": e.amount,
        "category": e.category,
        "payer_member_id": e.payer_member_id,
        "excluded": e.excluded,
        "image_hash": e.image_hash,
        "warnings": e.warnings,
    }


def _datetime(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def _state(row: dict[str, Any]) -> TripState:
    trip = TripRow(
        id=row["id"],
        name=row["name"],
        start_date=row["start_date"],
        end_date=row["end_date"],
        leader_member_id=row["leader_member_id"],
        payout=row["payout"],
        status=row["status"],
        admin_token_hash=row["admin_token_hash"],
        share_token_hash=row["share_token_hash"],
        is_demo=row["is_demo"],
    )
    members = [MemberRow(m["id"], m["trip_id"], m["name"], m["position"]) for m in row["members"]]
    expenses = [
        ExpenseRow(
            id=e["id"],
            trip_id=e["trip_id"],
            source=e["source"],
            merchant_name=e["merchant_name"],
            merchant_address=e["merchant_address"],
            paid_at=_datetime(e["paid_at"]),
            time_known=e["time_known"],
            amount=e["amount"],
            category=e["category"],
            payer_member_id=e["payer_member_id"],
            excluded=e["excluded"],
            image_hash=e["image_hash"],
            warnings=e["warnings"] or [],
            participant_ids=[p["member_id"] for p in e["expense_participants"]],
        )
        for e in row["expenses"]
    ]
    transfers = [
        TransferRow(
            t["id"], t["trip_id"], t["from_member_id"], t["to_member_id"], t["amount"], _datetime(t["sent_at"])
        )
        for t in row["transfers"]
    ]
    return TripState(trip, members, expenses, transfers)
