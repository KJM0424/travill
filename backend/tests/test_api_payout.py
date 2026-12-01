"""받을 계좌(PATCH /payout)와, 2024년 8월 1일 종료된 토스 아이디(toss.me)를 받지도 내보내지도 않는 것."""

import json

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


GARAM = {"bank": "테스트은행", "account_number": "1234 5678 90", "account_holder": "홍가람"}
GARAM_SAVED = {"bank": "테스트은행", "account_number": "1234567890", "account_holder": "홍가람"}


def no_toss(view):
    """응답 어디에도 종료된 토스 아이디 주소가 없다."""
    for t in view["transfers"]:
        assert t["pay_links"]["toss_me"] is None
        assert t["pay"] is None or t["pay"]["toss_me"] is None
        assert "toss.me" not in t["message"] and "토스:" not in t["message"]
    for m in view["members"]:
        assert m["payout"] is None or "toss_id" not in m["payout"]
    assert view["trip"]["payout"] is None or "toss_id" not in view["trip"]["payout"]


@pytest.mark.parametrize("raw", ["garam.k", "https://toss.me/garam", "가", "x" * 31])
def test_toss_id_in_request_is_silently_dropped(client, raw):
    trip_id, admin, _, view = finalized(client, payout={**TRIP["payout"], "toss_id": raw})
    assert view["trip"]["payout"]["account_holder"] == "홍가람"
    no_toss(view)
    state = client.app.state.repo.get_state(trip_id)
    assert "toss_id" not in state.trip.payout and "toss_id" not in state.members[0].payout


def test_toss_id_only_request_saves_nothing(client):
    trip_id, admin, _, view = finalized(client, payout={"toss_id": "garam.k"})
    assert view["trip"]["payout"] is None
    assert view["transfers"][0]["pay"] is None
    no_toss(view)


def test_stored_toss_id_is_never_sent(client):
    """예전 화면이 저장해 둔 toss_id가 DB에 남아 있어도 응답과 메시지에 나오지 않는다."""
    trip_id, admin, _ = new_trip(client, payout=None)
    ids = member_ids(client, trip_id, admin)
    client.app.state.repo.set_member_payout(trip_id, ids["가람"], {**GARAM_SAVED, "toss_id": "garam.k"}, True)
    client.post(f"/api/trips/{trip_id}/expenses", headers=admin,
                json={"merchant_name": "편의점", "amount": 9000, "payer_member_id": ids["가람"]})
    view = client.post(f"/api/trips/{trip_id}/finalize", headers=admin).json()
    no_toss(view)
    assert view["transfers"][0]["pay"]["copy_text"] == "테스트은행 1234567890 3000원"
    assert view["transfers"][0]["pay_links"]["toss"].startswith("supertoss://send?")


def test_patch_payout_after_finalize(client):
    trip_id, admin, member, view = finalized(client, payout=None)
    assert view["transfers"][0]["pay_links"] == {"toss": None, "toss_me": None}
    url = f"/api/trips/{trip_id}/payout"
    assert client.patch(url, headers=member, json=GARAM).json()["error_code"] == "ADMIN_ONLY"
    view = client.patch(url, headers=admin, json={**GARAM, "toss_id": "@garam.k"}).json()
    assert view["trip"]["status"] == "finalized"
    assert view["trip"]["payout"] == GARAM_SAVED
    no_toss(view)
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
    view = client.patch(f"/api/trips/{body['trip_id']}/payout", headers=admin, json={**GARAM, "toss_id": "Garam.K"}).json()
    # 총무 일행의 payout(members.payout)도 같이 바꾼다(사람마다 받을 계좌).
    assert fake.requests == [("GET", "/trips"), ("PATCH", "/trips"), ("PATCH", "/members")]
    assert seen == [{"payout": {**GARAM_SAVED, "updated_at": seen[0]["payout"]["updated_at"]}}]
    assert view["trip"]["payout"] == GARAM_SAVED
    assert client.get(f"/api/trips/{body['trip_id']}", headers=admin).json() == view


def test_supabase_set_payout_request_shape():
    requests: list[httpx.Request] = []

    def handler(request):
        requests.append(request)
        return httpx.Response(204)

    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=httpx.MockTransport(handler))
    repo.set_payout("t1", {"bank": "테스트은행"})
    [request] = requests
    assert request.method == "PATCH" and request.url.params["id"] == "eq.t1"
    assert json.loads(request.content) == {"payout": {"bank": "테스트은행"}}
