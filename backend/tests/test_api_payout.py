"""토스 아이디(toss_id), pay_links.toss_me, PATCH /payout."""

import httpx
import pytest
from fake_postgrest import FakePostgrest
from fastapi.testclient import TestClient
from test_api_util import TRIP, make_client, member_ids, new_trip

from app.config import Settings
from app.identity import MemoryAuth
from app.main import create_app
from app.repo.supabase import SupabaseRepo


@pytest.fixture
def client():
    return make_client()


def finalized(client, **changes):
    trip_id, admin, member = new_trip(client, **changes)
    ids = member_ids(client, trip_id, admin)
    client.post(
        f"/api/trips/{trip_id}/expenses", headers=admin,
        json={"merchant_name": "편의점", "amount": 9000, "payer_member_id": ids["가람"]},
    )
    view = client.post(f"/api/trips/{trip_id}/finalize", headers=admin).json()
    return trip_id, admin, member, view


@pytest.mark.parametrize(
    "raw", ["garam.k", " @Garam.K ", "toss.me/garam.k", "https://toss.me/GARAM.k", "TOSS.ME/garam.k"]
)
def test_toss_id_is_cleaned(client, raw):
    trip_id, admin, _ = new_trip(client, payout={**TRIP["payout"], "toss_id": raw})
    payout = client.get(f"/api/trips/{trip_id}", headers=admin).json()["trip"]["payout"]
    assert payout["toss_id"] == "garam.k"


@pytest.mark.parametrize("raw", ["a", "x" * 31, "가람", "garam k", "garam/k", "https://toss.me/"])
def test_bad_toss_id_is_422(client, raw):
    response = client.post("/api/trips", json={**TRIP, "payout": {"toss_id": raw}})
    assert response.status_code == 422
    assert response.json() == {"error_code": "INVALID_REQUEST", "message": "토스 아이디를 확인해 주세요."}


def test_pay_links_and_message_have_toss_me(client):
    _, _, _, view = finalized(client, payout={**TRIP["payout"], "toss_id": "garam.k"})
    transfer = view["transfers"][0]
    assert transfer["pay_links"]["toss_me"] == "https://toss.me/garam.k"
    assert transfer["pay_links"]["toss"].startswith("supertoss://send?")
    assert transfer["message"].splitlines()[-1] == "토스: https://toss.me/garam.k"


def test_toss_id_only_payout(client):
    _, _, _, view = finalized(client, payout={"toss_id": "garam.k"})
    transfer = view["transfers"][0]
    assert transfer["pay_links"] == {"toss": None, "toss_me": "https://toss.me/garam.k"}
    assert transfer["message"].splitlines()[1:] == ["토스: https://toss.me/garam.k"]


def test_patch_payout_after_finalize(client):
    trip_id, admin, member, view = finalized(client, payout=None)
    assert view["transfers"][0]["pay_links"] == {"toss": None, "toss_me": None}
    url = f"/api/trips/{trip_id}/payout"
    assert client.patch(url, headers=member, json={"toss_id": "garam.k"}).json()["error_code"] == "ADMIN_ONLY"
    assert client.patch(url, headers=admin, json={"toss_id": "가"}).status_code == 422
    view = client.patch(url, headers=admin, json={"bank": "테스트은행", "account_number": "1234 5678 90", "account_holder": "홍가람", "toss_id": "@garam.k"}).json()
    assert view["trip"]["status"] == "finalized"
    assert view["trip"]["payout"] == {
        "bank": "테스트은행", "account_number": "1234567890", "account_holder": "홍가람", "toss_id": "garam.k"
    }
    assert view["transfers"][0]["pay_links"]["toss_me"] == "https://toss.me/garam.k"
    assert client.get(f"/api/trips/{trip_id}", headers=member).json() == {**view, "role": "member"}
    # 본문은 payout 전체다. 빈 본문이면 계좌 정보가 지워진다.
    view = client.patch(url, headers=admin, json={}).json()
    assert view["trip"]["payout"] is None


def test_patch_payout_on_supabase():
    fake = FakePostgrest()
    seen: list[dict] = []
    original = fake._patch_trips

    def capture(params, body):
        seen.append(body)
        if "payout" in body:
            fake.db.set_payout(params["id"], body["payout"])
            return None
        return original(params, body)

    fake._patch_trips = capture
    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=fake.transport())
    client = TestClient(create_app(Settings(_env_file=None, repo="memory"), repo, MemoryAuth()))
    body = client.post("/api/trips", json=TRIP).json()
    admin = {"x-trip-token": body["admin_token"]}
    fake.requests.clear()
    view = client.patch(f"/api/trips/{body['trip_id']}/payout", headers=admin, json={"toss_id": "Garam.K"}).json()
    # 총무 일행의 payout(members.payout)도 같이 바꾼다(사람마다 받을 계좌).
    assert fake.requests == [("GET", "/trips"), ("PATCH", "/trips"), ("PATCH", "/members")]
    assert seen == [{"payout": {"bank": None, "account_number": None, "account_holder": None, "toss_id": "garam.k", "updated_at": seen[0]["payout"]["updated_at"]}}]
    assert view["trip"]["payout"]["toss_id"] == "garam.k"
    assert client.get(f"/api/trips/{body['trip_id']}", headers=admin).json() == view


def test_supabase_set_payout_request_shape():
    requests: list[httpx.Request] = []

    def handler(request):
        requests.append(request)
        return httpx.Response(204)

    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=httpx.MockTransport(handler))
    repo.set_payout("t1", {"toss_id": "garam.k"})
    [request] = requests
    assert request.method == "PATCH" and request.url.params["id"] == "eq.t1"
    assert request.content == b'{"payout":{"toss_id":"garam.k"}}'
