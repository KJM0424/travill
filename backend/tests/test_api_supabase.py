import json
from datetime import UTC, datetime

import httpx
import pytest
from test_api_util import TRIP

from app.repo.base import ExpenseRow, MemberRow, TransferRow, TripRow
from app.repo.supabase import RepoError, SupabaseRepo

TRIP_ID = "11111111-1111-1111-1111-111111111111"
A, B = "aaaaaaaa-0000-0000-0000-000000000000", "bbbbbbbb-0000-0000-0000-000000000000"
E1 = "eeeeeeee-0000-0000-0000-000000000000"


class FakeSupabase:
    """요청을 기록하고 정해 둔 응답을 돌려주는 가짜 전송."""

    def __init__(self, responses: dict[tuple[str, str], httpx.Response] | None = None):
        self.requests: list[httpx.Request] = []
        self.responses = responses or {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        key = (request.method, request.url.path.removeprefix("/rest/v1"))
        return self.responses.get(key, httpx.Response(201 if request.method == "POST" else 204))

    def body(self, i: int):
        return json.loads(self.requests[i].content)


def repo_with(fake: FakeSupabase) -> SupabaseRepo:
    return SupabaseRepo("https://demo.supabase.co/", "service-key", transport=httpx.MockTransport(fake))


def trip_row() -> TripRow:
    return TripRow(TRIP_ID, "부산", "2026-11-20", "2026-11-22", A, None, "open", "h1", "h2")


def test_headers_and_create_trip():
    fake = FakeSupabase()
    repo_with(fake).create_trip(trip_row(), [MemberRow(A, TRIP_ID, "가람", 0), MemberRow(B, TRIP_ID, "나래", 1)])
    first, second = fake.requests
    assert str(first.url) == "https://demo.supabase.co/rest/v1/trips"
    assert first.headers["apikey"] == "service-key"
    assert first.headers["authorization"] == "Bearer service-key"
    assert first.headers["prefer"] == "return=minimal"
    assert fake.body(0)["admin_token_hash"] == "h1"
    assert fake.body(1) == [
        {"id": A, "trip_id": TRIP_ID, "name": "가람", "position": 0},
        {"id": B, "trip_id": TRIP_ID, "name": "나래", "position": 1},
    ]


def test_create_trip_cleans_up_when_members_fail():
    fake = FakeSupabase({("POST", "/members"): httpx.Response(409, json={"message": "dup 가람"})})
    with pytest.raises(RepoError) as info:
        repo_with(fake).create_trip(trip_row(), [MemberRow(A, TRIP_ID, "가람", 0)])
    assert "가람" not in str(info.value)
    cleanup = fake.requests[-1]
    assert cleanup.method == "DELETE"
    assert cleanup.url.params["id"] == f"eq.{TRIP_ID}"


def test_get_state_parses_embedded_rows():
    row = {
        "id": TRIP_ID, "name": "부산", "start_date": "2026-11-20", "end_date": "2026-11-22",
        "leader_member_id": A, "payout": {"bank": "테스트은행", "account_number": "1234567890", "account_holder": None},
        "status": "finalized", "admin_token_hash": "h1", "share_token_hash": "h2", "is_demo": False,
        "members": [{"id": B, "trip_id": TRIP_ID, "name": "나래", "position": 1},
                    {"id": A, "trip_id": TRIP_ID, "name": "가람", "position": 0}],
        "expenses": [{
            "id": E1, "trip_id": TRIP_ID, "source": "manual", "merchant_name": "편의점",
            "merchant_address": None, "paid_at": "2026-11-21T09:30:00", "time_known": True,
            "amount": 12000, "category": "etc", "payer_member_id": A, "excluded": False,
            "image_hash": None, "warnings": [], "expense_participants": [{"member_id": A}, {"member_id": B}],
        }],
        "transfers": [{"id": "t1", "trip_id": TRIP_ID, "from_member_id": B, "to_member_id": A,
                       "amount": 6000, "sent_at": "2026-11-23T01:02:03+00:00"}],
    }
    fake = FakeSupabase({("GET", "/trips"): httpx.Response(200, json=[row])})
    state = repo_with(fake).get_state(TRIP_ID)
    request = fake.requests[0]
    assert request.url.params["id"] == f"eq.{TRIP_ID}"
    assert "expense_participants(member_id)" in request.url.params["select"]
    assert "prefer" not in request.headers
    assert state.trip.status == "finalized"
    assert state.expenses[0].paid_at == datetime(2026, 11, 21, 9, 30)
    assert state.expenses[0].participant_ids == [A, B]
    assert state.transfers[0].sent_at == datetime(2026, 11, 23, 1, 2, 3, tzinfo=UTC)

    # 저장소에서 읽은 행으로 TripView까지 만들 수 있다.
    from app.service import build_view

    view = build_view(state, "member")
    assert [m.name for m in view.members] == ["가람", "나래"]
    assert view.transfers[0].id == "t1"


def test_get_state_missing_trip():
    fake = FakeSupabase({("GET", "/trips"): httpx.Response(200, json=[])})
    assert repo_with(fake).get_state(TRIP_ID) is None


def _expense_row() -> ExpenseRow:
    return ExpenseRow(E1, TRIP_ID, "ai", "편의점", None, datetime(2026, 11, 21, 9, 30), True,
                      12000, "etc", A, False, "hmac", ["경고"], [A, B])


def test_add_expenses_uses_one_rpc():
    fake = FakeSupabase({("POST", "/rpc/add_expenses"): httpx.Response(204)})
    repo_with(fake).add_expenses([_expense_row()])
    assert len(fake.requests) == 1
    [row] = fake.body(0)["rows"]
    assert row["paid_at"] == "2026-11-21T09:30:00"
    assert row["participant_ids"] == [A, B]


def test_add_expenses_falls_back_when_rpc_missing():
    fake = FakeSupabase({("POST", "/rpc/add_expenses"): httpx.Response(404, json={"code": "PGRST202"})})
    repo_with(fake).add_expenses([_expense_row()])
    assert [r.url.path for r in fake.requests][1:] == ["/rest/v1/expenses", "/rest/v1/expense_participants"]
    assert "participant_ids" not in fake.body(1)[0]
    assert fake.body(2) == [{"expense_id": E1, "member_id": A}, {"expense_id": E1, "member_id": B}]


def test_add_expenses_other_rpc_error_raises():
    fake = FakeSupabase({("POST", "/rpc/add_expenses"): httpx.Response(400, json={})})
    with pytest.raises(RepoError):
        repo_with(fake).add_expenses([_expense_row()])
    assert len(fake.requests) == 1


def test_set_share_token_hash():
    fake = FakeSupabase()
    repo_with(fake).set_share_token_hash(TRIP_ID, "new-hash")
    [request] = fake.requests
    assert request.method == "PATCH" and request.url.params["id"] == f"eq.{TRIP_ID}"
    assert fake.body(0) == {"share_token_hash": "new-hash"}


def test_update_expense_replaces_participants():
    fake = FakeSupabase()
    repo_with(fake).update_expense(TRIP_ID, E1, {"amount": 1, "paid_at": None}, [B])
    by_method = {r.method: r for r in fake.requests}
    assert len(fake.requests) == 3
    patch, delete, post = by_method["PATCH"], by_method["DELETE"], by_method["POST"]
    assert patch.url.params["trip_id"] == f"eq.{TRIP_ID}"
    assert json.loads(patch.content) == {"amount": 1, "paid_at": None}
    assert delete.url.params["expense_id"] == f"eq.{E1}"
    assert json.loads(post.content) == [{"expense_id": E1, "member_id": B}]
    # 참여자는 지운 뒤에 넣는다(PATCH는 그와 동시에 갈 수 있다).
    order = [r.method for r in fake.requests if r.method != "PATCH"]
    assert order == ["DELETE", "POST"]


def test_set_participant_join_ignores_duplicates_and_leave_deletes():
    fake = FakeSupabase()
    repo = repo_with(fake)
    repo.set_participant(E1, A, True)
    repo.set_participant(E1, A, False)
    join, leave = fake.requests
    assert join.headers["prefer"].startswith("resolution=ignore-duplicates")
    assert leave.method == "DELETE" and leave.url.params["member_id"] == f"eq.{A}"


def test_finalize_and_reopen_use_rpc():
    fake = FakeSupabase()
    repo = repo_with(fake)
    repo.finalize(TRIP_ID, [TransferRow("t1", TRIP_ID, B, A, 6000)])
    repo.reopen(TRIP_ID)
    assert fake.requests[0].url.path == "/rest/v1/rpc/finalize_trip"
    assert fake.body(0) == {"trip_id": TRIP_ID, "rows": [{"id": "t1", "from_member_id": B, "to_member_id": A, "amount": 6000}]}
    assert fake.requests[1].url.path == "/rest/v1/rpc/reopen_trip"
    assert fake.body(1) == {"trip_id": TRIP_ID}


def test_set_sent():
    fake = FakeSupabase()
    repo_with(fake).set_sent(TRIP_ID, "t1", datetime(2026, 11, 23, tzinfo=UTC))
    assert fake.body(0) == {"sent_at": "2026-11-23T00:00:00+00:00"}


def test_timeout_and_errors_raise_repo_error_without_body():
    def slow(request):
        raise httpx.ReadTimeout("timed out", request=request)

    repo = SupabaseRepo("https://demo.supabase.co", "k", transport=httpx.MockTransport(slow))
    with pytest.raises(RepoError):
        repo.get_state(TRIP_ID)
    assert repo._client.timeout.read == 10


def test_repo_error_becomes_fixed_500():
    from fastapi.testclient import TestClient

    from app.config import Settings
    from app.main import create_app

    fake = FakeSupabase({("POST", "/trips"): httpx.Response(500, json={"message": "boom"})})
    app = create_app(Settings(_env_file=None, repo="memory"), repo_with(fake))
    response = TestClient(app, raise_server_exceptions=False).post("/api/trips", json=TRIP)
    assert response.status_code == 500
    assert response.json()["error_code"] == "INTERNAL_ERROR"
