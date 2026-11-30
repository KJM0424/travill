"""SupabaseRepo가 보내는 요청만 알아듣는 가짜 PostgREST. 왕복 수를 세는 테스트에 쓴다."""

import json
from datetime import datetime

import httpx

from app.repo.base import ExpenseRow, MemberRow, TransferRow, TripRow
from app.repo.memory import MemoryRepo


class FakePostgrest:
    """요청을 MemoryRepo 조작으로 바꾼다. requests에 (메서드, 경로)를 쌓는다."""

    def __init__(self, delay_s: float = 0.0, accounts: bool = True) -> None:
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
        if not self.accounts and ("owner_user_id" in params.get("select", "") or path in ("/profiles", "/notifications")):
            code = "42703" if path == "/trips" else "PGRST205"
            return httpx.Response(400 if path == "/trips" else 404, json={"code": code})
        body = json.loads(request.content) if request.content else None
        handler = getattr(self, f"_{request.method.lower()}_{path.strip('/').replace('/', '_')}", None)
        if handler is None:
            return httpx.Response(404, json={"code": "PGRST202"})
        return handler(params, body) or httpx.Response(204)

    # --- 읽기
    def _get_trips(self, params, _):
        state = self.db.get_state(params["id"])
        if state is None:
            return httpx.Response(200, json=[])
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
        return httpx.Response(200, json=[row])

    def _get_profiles(self, params, _):
        return httpx.Response(200, json=[])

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
        self.db.set_share_token_hash(params["id"], body["share_token_hash"])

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
