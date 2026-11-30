"""SupabaseRepo가 보내는 요청만 알아듣는 가짜 PostgREST. 왕복 수를 세는 테스트에 쓴다."""

import json
from datetime import datetime

import httpx

from app.repo.base import ExpenseRow, MemberRow, TransferRow, TripRow
from app.repo.memory import MemoryRepo


class FakePostgrest:
    """요청을 MemoryRepo 조작으로 바꾼다. requests에 (메서드, 경로)를 쌓는다."""

    def __init__(
        self, delay_s: float = 0.0, accounts: bool = True, member_payout: bool = True, friends: bool = True
    ) -> None:
        self.friends = friends  # False면 006_friends.sql을 실행하지 않은 DB처럼 군다.
        self.member_payout = member_payout  # False면 004_member_payout.sql을 실행하지 않은 DB처럼 군다.
        self.db = MemoryRepo()
        self.accounts = accounts  # False면 003_accounts.sql을 실행하지 않은 DB처럼 군다.
        self.requests: list[tuple[str, str]] = []
        self.delay_s = delay_s

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if self.delay_s:
            import time

            time.sleep(self.delay_s)
        path = request.url.path.removeprefix("/rest/v1")
        self.requests.append((request.method, path))
        params = {k: v.removeprefix("eq.") for k, v in request.url.params.items()}
        body = json.loads(request.content) if request.content else None
        if not self.friends and path == "/friends":
            return httpx.Response(404, json={"code": "PGRST205"})
        if not self.member_payout and _uses_member_payout(request.method, path, params, body):
            return httpx.Response(400, json={"code": "42703"})
        if not self.accounts and ("owner_user_id" in params.get("select", "") or path in ("/profiles", "/notifications")):
            code = "42703" if path == "/trips" else "PGRST205"
            return httpx.Response(400 if path == "/trips" else 404, json={"code": code})
        handler = getattr(self, f"_{request.method.lower()}_{path.strip('/').replace('/', '_')}", None)
        if handler is None:
            return httpx.Response(404, json={"code": "PGRST202"})
        return handler(params, body) or httpx.Response(204)

    # --- 읽기
    def _get_trips(self, params, _):
        if "or" in params:  # 내 여행: (owner_user_id.eq.U,id.in.(...))
            import re

            owner = re.search(r"owner_user_id\.eq\.([^,)]+)", params["or"]).group(1)
            ids = re.search(r"id\.in\.\(([^)]*)\)", params["or"])
            wanted = set(ids.group(1).split(",")) if ids else set()
            states = [s for s in reversed(self._states()) if s.trip.owner_user_id == owner or s.trip.id in wanted]
            return httpx.Response(200, json=[self._trip_row(s) for s in states])
        state = self.db.get_state(params["id"])
        if state is None:
            return httpx.Response(200, json=[])
        return httpx.Response(200, json=[self._trip_row(state)])

    def _trip_row(self, state):
        t = state.trip
        row = {
            **{k: getattr(t, k) for k in t.__dataclass_fields__},
            "members": [m.__dict__ for m in state.members],
            "expenses": [
                {
                    **{k: v for k, v in e.__dict__.items() if k != "participant_ids"},
                    "paid_at": e.paid_at.isoformat() if e.paid_at else None,
                    "expense_participants": [{"member_id": m} for m in e.participant_ids],
                }
                for e in state.expenses
            ],
            "transfers": [
                {**t.__dict__, "sent_at": t.sent_at.isoformat() if t.sent_at else None}
                for t in state.transfers
            ],
        }
        return row

    def _get_profiles(self, params, _):
        if params.get("select") == "payout":
            return httpx.Response(200, json=[{"payout": self.db.profile_payout(params["user_id"])}])
        fields = params.get("select", "").split(",")
        if "user_id" in params and params["user_id"].startswith("in.("):
            ids = params["user_id"][4:-1].split(",")
            return httpx.Response(200, json=[{k: getattr(p, k) for k in fields} for p in self.db.profiles(ids)])
        if "email" in params:
            found = self.db.profile_by_email(params["email"])
            return httpx.Response(200, json=[{k: getattr(found, k) for k in fields}] if found else [])
        return httpx.Response(200, json=[])

    def _post_profiles(self, _, body):
        from app.repo.base import Profile

        self.db.upsert_profile(Profile(**body))

    def _get_friends(self, params, _):
        if "user_id" in params:
            return httpx.Response(200, json=[{"friend_user_id": f} for f in self.db.friend_ids(params["user_id"])])
        return httpx.Response(200, json=[])

    def _post_friends(self, _, body):
        assert len({frozenset(r) for r in body}) == 1  # 한 번에 넣는 행들의 키가 같다.
        self.db.add_friend(body[0]["user_id"], body[0]["friend_user_id"])

    def _delete_friends(self, params, _):
        import re

        a, b = re.findall(r"user_id\.eq\.([^,)]+)", params["or"])[:2]
        self.db.remove_friend(a, b)

    def _get_members(self, params, _):
        if "user_id" in params:
            ids = [s.trip.id for s in self._states() if any(m.user_id == params["user_id"] for m in s.members)]
            return httpx.Response(200, json=[{"trip_id": i} for i in ids])
        return httpx.Response(200, json=[])

    def _patch_members(self, params, body):
        for state in self._states():
            for m in state.members:
                if m.id == params.get("id") and "payout" in body:
                    leader = m.id == state.trip.leader_member_id
                    trip_payout = state.trip.payout
                    self.db.set_member_payout(state.trip.id, m.id, body["payout"], leader)
                    if leader:  # trips.payout은 따로 PATCH된다.
                        self.db._trips[state.trip.id].payout = trip_payout
                if "user_id" in body and (m.id == params.get("id") or m.user_id == params.get("user_id")):
                    self.db._members[state.trip.id][m.position].user_id = body["user_id"]

    def _patch_profiles(self, params, body):
        self.db.set_profile_payout(params["user_id"], body["payout"])

    # --- 쓰기
    def _post_trips(self, _, body):
        if not self.accounts and "owner_user_id" in body:
            return httpx.Response(400, json={"code": "PGRST204"})
        self._pending_trip = body

    def _post_members(self, _, body):
        if not self.accounts and any("user_id" in m for m in body):
            return httpx.Response(400, json={"code": "PGRST204"})
        self.db.create_trip(TripRow(**self._pending_trip), [MemberRow(**m) for m in body])

    def _post_expenses(self, _, body):
        self.db.add_expenses([_expense(r, []) for r in body])

    def _post_rpc_add_expenses(self, _, body):
        self.db.add_expenses([_expense(r, r["participant_ids"]) for r in body["rows"]])

    def _post_expense_participants(self, _, body):
        for link in body if isinstance(body, list) else [body]:
            self.db.set_participant(link["expense_id"], link["member_id"], True)

    def _delete_expense_participants(self, params, _):
        for state in self._states():
            for e in state.expenses:
                if e.id == params["expense_id"]:
                    keep = [] if "member_id" not in params else [
                        m for m in e.participant_ids if m != params["member_id"]
                    ]
                    self.db.update_expense(state.trip.id, e.id, {}, keep)

    def _patch_expenses(self, params, body):
        fields = {k: datetime.fromisoformat(v) if k == "paid_at" and v else v for k, v in body.items()}
        self.db.update_expense(params["trip_id"], params["id"], fields, None)

    def _delete_expenses(self, params, _):
        self.db.delete_expense(params["trip_id"], params["id"])

    def _post_rpc_finalize_trip(self, _, body):
        rows = [TransferRow(r["id"], body["trip_id"], r["from_member_id"], r["to_member_id"], r["amount"]) for r in body["rows"]]
        self.db.finalize(body["trip_id"], rows)

    def _post_rpc_reopen_trip(self, _, body):
        self.db.reopen(body["trip_id"])

    def _patch_transfers(self, params, body):
        sent = datetime.fromisoformat(body["sent_at"]) if body["sent_at"] else None
        self.db.set_sent(params["trip_id"], params["id"], sent)

    def _patch_trips(self, params, body):
        trip = self.db._trips[params["id"]]
        for key, value in body.items():
            setattr(trip, key, value)

    def _post_notifications(self, _, body):
        from app.repo.base import Notification

        self.db.add_notifications([
            Notification(**{**n, "created_at": datetime.fromisoformat(n["created_at"])}) for n in body
        ])

    def _get_notifications(self, params, _):
        rows = []
        for n in self.db.notifications(params["user_id"]):
            rows.append({
                "id": n.id, "user_id": n.user_id, "trip_id": n.trip_id, "kind": n.kind, "message": n.message,
                "created_at": n.created_at.isoformat(), "read_at": n.read_at.isoformat() if n.read_at else None,
                "trips": {"name": n.trip_name} if n.trip_id else None,
            })
        return httpx.Response(200, json=rows)

    def _patch_notifications(self, params, body):
        self.db.mark_read(params["user_id"], datetime.fromisoformat(body["read_at"]))

    def _post_recognition_logs(self, _, body):
        return httpx.Response(201)

    def _states(self):
        return [self.db.get_state(i) for i in list(self.db._trips)]


def _expense(r: dict, participants: list[str]) -> ExpenseRow:
    return ExpenseRow(
        id=r["id"], trip_id=r["trip_id"], source=r["source"], merchant_name=r["merchant_name"],
        merchant_address=r["merchant_address"],
        paid_at=datetime.fromisoformat(r["paid_at"]) if r["paid_at"] else None,
        time_known=r["time_known"], amount=r["amount"], category=r["category"],
        payer_member_id=r["payer_member_id"], excluded=r["excluded"], image_hash=r["image_hash"],
        warnings=r["warnings"], participant_ids=list(participants),
    )


def _uses_member_payout(method: str, path: str, params: dict, body) -> bool:
    select = params.get("select", "")
    if method == "GET":
        return "user_id,payout" in select or (path in ("/members", "/profiles") and "payout" in select)
    rows = body if isinstance(body, list) else [body]
    return path in ("/members", "/profiles") and any(isinstance(r, dict) and "payout" in r for r in rows)
