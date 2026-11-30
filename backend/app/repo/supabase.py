"""Supabase REST(PostgREST) 저장소. service role 키로 부른다."""

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any

import httpx

from app.repo.base import (
    AccountsNotReady,
    ExpenseRow,
    MemberRow,
    Notification,
    Profile,
    TransferRow,
    TripRow,
    TripState,
)

_TRIP_COLUMNS = "id,name,start_date,end_date,leader_member_id,payout,status,admin_token_hash,share_token_hash,is_demo,"
_TRIP_REST = (
    "expenses(id,trip_id,source,merchant_name,merchant_address,paid_at,time_known,amount,"
    "category,payer_member_id,excluded,image_hash,warnings,expense_participants(member_id)),"
    "transfers(id,trip_id,from_member_id,to_member_id,amount,sent_at)"
)
# 003_accounts.sql의 열까지 읽는 조회. 열이 없는 DB에서는 TRIP_SELECT로 물러난다.
TRIP_SELECT_ACCOUNTS = (
    _TRIP_COLUMNS + "owner_user_id,members(id,trip_id,name,position,user_id)," + _TRIP_REST
)
# 004_member_payout.sql의 members.payout까지 읽는 조회. 열이 없으면 TRIP_SELECT_ACCOUNTS로 물러난다.
TRIP_SELECT_PAYOUT = (
    _TRIP_COLUMNS + "owner_user_id,members(id,trip_id,name,position,user_id,payout)," + _TRIP_REST
)
# 다시 확인하기 전까지 "003 없음"을 기억하는 시간.
NOT_READY_RECHECK_S = 60.0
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
        self._accounts_ready: bool | None = None
        self._not_ready_at = 0.0
        self._payout_ready: bool | None = None
        self._friends_ready: bool | None = None
        self._friends_not_ready_at = 0.0
        self._payout_not_ready_at = 0.0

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
            rows = [_member_json(m) for m in members]
            # 004가 없는 DB에는 members.payout을 보내지 않는다(총무 계좌는 trips.payout에 있다).
            if any(m.payout for m in members) and self.member_payout_ready():
                rows = [{**row, "payout": m.payout} for row, m in zip(rows, members, strict=True)]
            # PostgREST는 한 번에 넣는 행들의 키가 모두 같아야 한다(다르면 400).
            # 한 명이라도 계정에 묶였으면 나머지에도 user_id를 null로 채운다.
            if any("user_id" in row for row in rows):
                rows = [{"user_id": None, **row} for row in rows]
            self._call("POST", "/members", json=rows)
        except RepoError:
            self._try_delete("/trips", {"id": f"eq.{trip.id}"})
            raise

    def get_state(self, trip_id: str) -> TripState | None:
        """한 번의 요청으로 여행과 딸린 행을 모두 읽는다."""
        rows = self._select_trips({"id": f"eq.{trip_id}"})
        if not rows:
            return None
        return _state(rows[0])

    def _select_trips(self, params: dict[str, str]) -> list[dict[str, Any]]:
        if self._known_ready() is not False and self._known_payout_ready() is not False:
            try:
                rows = self._call(
                    "GET", "/trips", params={**params, "select": TRIP_SELECT_PAYOUT}, prefer=""
                )
                self._payout_ready = self._accounts_ready = True
                return rows
            except RepoError as exc:
                if exc.status_code != 400:
                    raise
                # 004(또는 003)를 실행하지 않았다. 한 단계 앞의 조회로 물러난다.
                self._payout_ready, self._payout_not_ready_at = False, time.monotonic()
        if self._known_ready() is not False:
            try:
                return self._call(
                    "GET", "/trips", params={**params, "select": TRIP_SELECT_ACCOUNTS}, prefer=""
                )
            except RepoError as exc:
                if exc.status_code != 400:
                    raise
                # 003을 실행하지 않아 열이 없다. 예전 조회로 물러난다.
                self._mark_not_ready()
        return self._call("GET", "/trips", params={**params, "select": TRIP_SELECT}, prefer="")

    def _known_ready(self) -> bool | None:
        if self._accounts_ready is False and time.monotonic() - self._not_ready_at > NOT_READY_RECHECK_S:
            self._accounts_ready = None
        return self._accounts_ready

    def _known_payout_ready(self) -> bool | None:
        if self._payout_ready is False and time.monotonic() - self._payout_not_ready_at > NOT_READY_RECHECK_S:
            self._payout_ready = None
        return self._payout_ready

    def member_payout_ready(self) -> bool:
        """members.payout 열이 있는지 한 번 보고 기억한다."""
        known = self._known_payout_ready()
        if known is not None:
            return known
        try:
            self._call("GET", "/members", params={"select": "payout", "limit": "1"}, prefer="")
        except RepoError as exc:
            if exc.status_code != 400:
                raise
            self._payout_ready, self._payout_not_ready_at = False, time.monotonic()
            return False
        self._payout_ready = True
        return True

    def set_member_payout(
        self, trip_id: str, member_id: str, payout: dict[str, Any] | None, is_leader: bool
    ) -> None:
        """일행의 받을 계좌. 총무 일행이면 trips.payout도 같이 바꾼다."""
        ready = self.member_payout_ready()
        if not ready and not is_leader:
            raise AccountsNotReady()
        if is_leader:
            self._call("PATCH", "/trips", params={"id": f"eq.{trip_id}"}, json={"payout": payout})
        if ready:
            self._call(
                "PATCH",
                "/members",
                params={"id": f"eq.{member_id}", "trip_id": f"eq.{trip_id}"},
                json={"payout": payout},
            )

    def profile_payout(self, user_id: str) -> dict[str, Any] | None:
        """계정의 기본 받을 계좌. 004가 없으면 None."""
        if not self.accounts_ready() or not self.member_payout_ready():
            return None
        rows = self._call(
            "GET", "/profiles", params={"user_id": f"eq.{user_id}", "select": "payout"}, prefer=""
        )
        return rows[0]["payout"] if rows else None

    def set_profile_payout(self, user_id: str, payout: dict[str, Any] | None) -> None:
        """계정의 기본 받을 계좌를 바꾼다."""
        if not self.accounts_ready() or not self.member_payout_ready():
            raise AccountsNotReady()
        self._call("PATCH", "/profiles", params={"user_id": f"eq.{user_id}"}, json={"payout": payout})

    def friends_ready(self) -> bool:
        """friends 테이블이 있는지 한 번 보고 기억한다(없으면 60초 뒤 다시 본다)."""
        if self._friends_ready is False and time.monotonic() - self._friends_not_ready_at > NOT_READY_RECHECK_S:
            self._friends_ready = None
        if self._friends_ready is not None:
            return self._friends_ready
        try:
            self._call("GET", "/friends", params={"select": "user_id", "limit": "1"}, prefer="")
        except RepoError as exc:
            if exc.status_code not in (400, 404):
                raise
            self._friends_ready, self._friends_not_ready_at = False, time.monotonic()
            return False
        self._friends_ready = True
        return True

    def friend_ids(self, user_id: str) -> list[str]:
        """내 친구의 계정 id. 006이 없으면 빈 목록."""
        if not self.friends_ready():
            return []
        rows = self._call(
            "GET", "/friends", params={"user_id": f"eq.{user_id}", "select": "friend_user_id"}, prefer=""
        )
        return sorted(r["friend_user_id"] for r in rows)

    def add_friend(self, user_id: str, friend_user_id: str) -> None:
        """양쪽 행을 한 번에 넣는다. 이미 있으면 그대로 둔다."""
        if not self.friends_ready():
            raise AccountsNotReady()
        self._call(
            "POST",
            "/friends",
            json=[
                {"user_id": user_id, "friend_user_id": friend_user_id},
                {"user_id": friend_user_id, "friend_user_id": user_id},
            ],
            prefer="resolution=ignore-duplicates,return=minimal",
        )

    def remove_friend(self, user_id: str, friend_user_id: str) -> None:
        """양쪽 행을 한 번에 지운다."""
        if not self.friends_ready():
            raise AccountsNotReady()
        pair = f"and(user_id.eq.{user_id},friend_user_id.eq.{friend_user_id})"
        back = f"and(user_id.eq.{friend_user_id},friend_user_id.eq.{user_id})"
        self._call("DELETE", "/friends", params={"or": f"({pair},{back})"})

    def _mark_not_ready(self) -> None:
        self._accounts_ready, self._not_ready_at = False, time.monotonic()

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

    def set_payout(self, trip_id: str, payout: dict[str, Any] | None) -> None:
        """받을 계좌와 토스 아이디. trips.payout jsonb를 통째로 바꾼다."""
        self._call("PATCH", "/trips", params={"id": f"eq.{trip_id}"}, json={"payout": payout})

    def set_share_token_hash(self, trip_id: str, share_token_hash: str) -> None:
        """친구 토큰의 해시를 바꾼다."""
        self._call("PATCH", "/trips", params={"id": f"eq.{trip_id}"}, json={"share_token_hash": share_token_hash})

    def warm(self) -> None:
        """시작할 때 연결(DNS, TLS)을 미리 열어 둔다. 실패해도 넘어간다."""
        try:
            self._call("GET", "/trips", params={"select": "id", "limit": "1"}, prefer="")
        except RepoError:
            pass

    # ---------- 계정 (003_accounts.sql) ----------

    def accounts_ready(self) -> bool:
        """profiles 테이블이 있는지 한 번 보고 기억한다."""
        known = self._known_ready()
        if known is not None:
            return known
        try:
            self._call("GET", "/profiles", params={"select": "user_id", "limit": "1"}, prefer="")
        except RepoError as exc:
            if exc.status_code not in (400, 404):
                raise
            self._mark_not_ready()
            return False
        self._accounts_ready = True
        return True

    def _require(self) -> None:
        if not self.accounts_ready():
            raise AccountsNotReady()

    def upsert_profile(self, profile: Profile) -> None:
        """가입한 계정의 이메일과 이름."""
        self._require()
        self._call(
            "POST",
            "/profiles",
            json={"user_id": profile.user_id, "email": profile.email, "display_name": profile.display_name},
            prefer="resolution=merge-duplicates,return=minimal",
        )

    def profile_by_email(self, email: str) -> Profile | None:
        """이메일로 계정 찾기."""
        self._require()
        rows = self._call(
            "GET", "/profiles", params={"email": f"eq.{email}", "select": "user_id,email,display_name"}, prefer=""
        )
        return Profile(**rows[0]) if rows else None

    def profiles(self, user_ids: list[str]) -> list[Profile]:
        """여러 계정."""
        self._require()
        if not user_ids:
            return []
        rows = self._call(
            "GET",
            "/profiles",
            params={
                "user_id": f"in.({','.join(user_ids)})",
                "select": "user_id,email,display_name" + (",payout" if self.member_payout_ready() else ""),
            },
            prefer="",
        )
        return [Profile(**r) for r in rows]

    def set_trip_owner(self, trip_id: str, user_id: str) -> None:
        """여행의 주인."""
        self._require()
        self._call("PATCH", "/trips", params={"id": f"eq.{trip_id}"}, json={"owner_user_id": user_id})

    def link_member(self, trip_id: str, member_id: str, user_id: str) -> None:
        """같은 여행에서 그 계정의 예전 연결을 풀고 새 일행에 묶는다(유일 색인 때문에 순서가 있다)."""
        self._require()
        self._call(
            "PATCH",
            "/members",
            params={"trip_id": f"eq.{trip_id}", "user_id": f"eq.{user_id}"},
            json={"user_id": None},
        )
        self._call(
            "PATCH", "/members", params={"id": f"eq.{member_id}", "trip_id": f"eq.{trip_id}"}, json={"user_id": user_id}
        )

    def user_trips(self, user_id: str, limit: int = 50) -> list[TripState]:
        """내 계정에 묶인 일행의 여행 id를 읽고, 주인인 여행과 함께 한 번에 읽는다."""
        self._require()
        linked = self._call(
            "GET", "/members", params={"user_id": f"eq.{user_id}", "select": "trip_id"}, prefer=""
        )
        conditions = [f"owner_user_id.eq.{user_id}"]
        trip_ids = sorted({r["trip_id"] for r in linked})
        if trip_ids:
            conditions.append(f"id.in.({','.join(trip_ids)})")
        rows = self._select_trips(
            {"or": f"({','.join(conditions)})", "order": "created_at.desc", "limit": str(limit)}
        )
        return [_state(r) for r in rows]

    def add_notifications(self, items: list[Notification]) -> None:
        """알림을 넣는다."""
        self._require()
        if not items:
            return
        self._call(
            "POST",
            "/notifications",
            json=[
                {
                    "id": n.id,
                    "user_id": n.user_id,
                    "trip_id": n.trip_id,
                    "kind": n.kind,
                    "message": n.message,
                    "created_at": n.created_at.isoformat(),
                }
                for n in items
            ],
        )

    def notifications(self, user_id: str, limit: int = 50) -> list[Notification]:
        """최근 알림. 여행 이름은 trips를 붙여 읽는다."""
        self._require()
        rows = self._call(
            "GET",
            "/notifications",
            params={
                "user_id": f"eq.{user_id}",
                "select": "id,user_id,trip_id,kind,message,created_at,read_at,trips(name)",
                "order": "created_at.desc",
                "limit": str(limit),
            },
            prefer="",
        )
        return [
            Notification(
                id=r["id"],
                user_id=r["user_id"],
                trip_id=r["trip_id"],
                kind=r["kind"],
                message=r["message"],
                created_at=datetime.fromisoformat(r["created_at"]),
                read_at=_datetime(r["read_at"]),
                trip_name=(r.get("trips") or {}).get("name"),
            )
            for r in rows
        ]

    def mark_read(self, user_id: str, read_at: datetime) -> None:
        """안 읽은 알림을 모두 읽음으로."""
        self._require()
        self._call(
            "PATCH",
            "/notifications",
            params={"user_id": f"eq.{user_id}", "read_at": "is.null"},
            json={"read_at": read_at.isoformat()},
        )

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
        # 003을 실행하지 않은 DB에서도 만들 수 있게 값이 있을 때만 보낸다.
        **({"owner_user_id": trip.owner_user_id} if trip.owner_user_id else {}),
    }


def _member_json(member: MemberRow) -> dict[str, Any]:
    row = {"id": member.id, "trip_id": member.trip_id, "name": member.name, "position": member.position}
    if member.user_id:
        row["user_id"] = member.user_id
    return row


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
        owner_user_id=row.get("owner_user_id"),
    )
    members = [
        MemberRow(m["id"], m["trip_id"], m["name"], m["position"], m.get("user_id"), m.get("payout"))
        for m in row["members"]
    ]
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
