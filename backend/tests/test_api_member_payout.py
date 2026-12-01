"""사람마다 받을 계좌(members[].payout, transfers[].pay, 계정의 기본 계좌)."""

import pytest
from fake_postgrest import FakePostgrest
from fastapi.testclient import TestClient
from test_api_util import TRIP, make_client, member_ids, new_trip

from app.config import Settings
from app.identity import MemoryAuth
from app.main import create_app
from app.repo.supabase import SupabaseRepo

NARAE = {"bank": "테스트은행", "account_number": "9999-11-222333", "account_holder": "이나래"}


@pytest.fixture
def client():
    return make_client()


def nara_receives(client, trip_id, admin):
    """다온이 낸 결제를 나래가 대신 낸 것으로 만들어, 나래가 받는 송금이 생기게 한다."""
    ids = member_ids(client, trip_id, admin)
    return ids, client.post(
        f"/api/trips/{trip_id}/expenses", headers=admin,
        json={"merchant_name": "횟집", "amount": 30000, "payer_member_id": ids["나래"]},
    ).json()


def test_member_payout_and_pay_for_non_leader(client):
    trip_id, admin, member = new_trip(client)
    ids, view = nara_receives(client, trip_id, admin)
    to_narae = [t for t in view["transfers"] if t["to_member_id"] == ids["나래"]]
    assert to_narae and all(t["pay"] is None for t in to_narae)
    # 친구 토큰으로도 저장할 수 있다.
    view = client.put(f"/api/trips/{trip_id}/members/{ids['나래']}/payout", headers=member, json=NARAE).json()
    by_name = {m["name"]: m["payout"] for m in view["members"]}
    assert by_name["나래"] == {"bank": "테스트은행", "account_number": "9999-11-222333", "account_holder": "이나래", "updated_at": by_name["나래"]["updated_at"]}
    assert by_name["가람"]["account_number"] == "1234-56-7890123"  # 총무 일행 = trip.payout
    assert by_name["다온"] is None
    transfer = next(t for t in view["transfers"] if t["to_member_id"] == ids["나래"])
    assert transfer["pay"] == {
        "bank": "테스트은행", "account_number": "999911222333", "account_holder": "이나래",
        "toss_me": None, "copy_text": f"테스트은행 999911222333 {transfer['amount']}원",
        "updated_at": by_name["나래"]["updated_at"],
    }
    assert transfer["pay_links"]["toss_me"] is None
    assert "계좌: 테스트은행 9999-11-222333 (예금주 이나래)" in transfer["message"]
    assert "토스" not in transfer["message"] and "toss.me" not in transfer["message"]


def test_member_payout_copy_text_and_clear(client):
    trip_id, admin, _ = new_trip(client)
    ids, _ = nara_receives(client, trip_id, admin)
    url = f"/api/trips/{trip_id}/members/{ids['나래']}/payout"
    view = client.put(url, headers=admin, json={"bank": "테스트은행", "account_number": "1000-00-785112", "account_holder": "이나래"}).json()
    pay = next(t["pay"] for t in view["transfers"] if t["to_member_id"] == ids["나래"])
    assert pay["copy_text"] == "테스트은행 100000785112 10000원" and pay["toss_me"] is None
    view = client.put(url, headers=admin, json={}).json()
    assert {m["name"]: m["payout"] for m in view["members"]}["나래"] is None
    assert client.put(url, headers=admin, json={"account_number": "1000-00-557308"}).status_code == 422
    assert client.put(f"/api/trips/{trip_id}/members/nope/payout", headers=admin, json={}).status_code == 404


def test_leader_payout_is_trip_payout(client):
    trip_id, admin, _ = new_trip(client)
    ids = member_ids(client, trip_id, admin)
    view = client.put(f"/api/trips/{trip_id}/members/{ids['가람']}/payout", headers=admin, json={"bank": "테스트은행", "account_number": "1000-00-526683", "account_holder": "홍가람"}).json()
    assert {**view["trip"]["payout"], "updated_at": None} == {**view["members"][0]["payout"], "updated_at": None}
    view = client.patch(f"/api/trips/{trip_id}/payout", headers=admin, json={"bank": "테스트은행", "account_number": "1234567890", "account_holder": "홍가람"}).json()
    assert {**view["members"][0]["payout"], "updated_at": None} == {**view["trip"]["payout"], "updated_at": None}


def test_member_payout_after_finalize(client):
    trip_id, admin, member = new_trip(client)
    ids, _ = nara_receives(client, trip_id, admin)
    client.post(f"/api/trips/{trip_id}/finalize", headers=admin)
    view = client.put(f"/api/trips/{trip_id}/members/{ids['나래']}/payout", headers=member, json=NARAE).json()
    assert view["trip"]["status"] == "finalized"
    assert any(t["pay"] and t["pay"]["account_holder"] == "이나래" for t in view["transfers"] if t["to_member_id"] == ids["나래"])


def signup(client, email, name):
    body = client.post("/api/auth/signup", json={"email": email, "password": "password-1", "display_name": name}).json()
    return {"Authorization": f"Bearer {body['access_token']}"}


def test_default_payout_copy_and_save_back(client):
    a = signup(client, "garam@example.com", "가람")
    b = signup(client, "narae@example.com", "나래")
    me = client.put("/api/me/payout", headers=a, json={"bank": "테스트은행", "account_number": "1000-00-526683", "account_holder": "홍가람"}).json()
    assert me["user"]["payout"]["account_number"] == "1000-00-526683"
    # 계좌 없이 여행을 만들면 계정의 기본 계좌가 총무 일행(= trip.payout)으로 복사된다.
    body = client.post("/api/trips", json={**TRIP, "payout": None}, headers=a).json()
    view = client.get(f"/api/trips/{body['trip_id']}", headers=a).json()
    assert view["trip"]["payout"]["account_number"] == "1000-00-526683" and view["members"][0]["payout"]["account_number"] == "1000-00-526683"
    ids = {m["name"]: m["id"] for m in view["members"]}
    # 나래는 기본 계좌가 없다. 여행 안에서 자기 계좌를 저장하면 기본 계좌에도 들어간다.
    client.post(f"/api/trips/{body['trip_id']}/invites", headers=a, json={"member_id": ids["나래"], "email": "narae@example.com"})
    client.put(f"/api/trips/{body['trip_id']}/members/{ids['나래']}/payout", headers=b, json={"bank": "테스트은행", "account_number": "1000-00-785112", "account_holder": "이나래"})
    assert client.get("/api/me", headers=b).json()["user"]["payout"]["account_number"] == "1000-00-785112"
    # 다른 여행에 초대되면 비어 있는 일행 계좌로 복사된다.
    body2 = client.post("/api/trips", json={**TRIP, "name": "둘째"}, headers=a).json()
    view2 = client.get(f"/api/trips/{body2['trip_id']}", headers=a).json()
    ids2 = {m["name"]: m["id"] for m in view2["members"]}
    view2 = client.post(f"/api/trips/{body2['trip_id']}/invites", headers=a, json={"member_id": ids2["나래"], "email": "narae@example.com"}).json()
    assert {m["name"]: m["payout"] for m in view2["members"]}["나래"]["account_number"] == "1000-00-785112"
    # 여행 만들기에 계좌를 주면 기본 계좌 대신 그것을 쓴다.
    assert view2["trip"]["payout"]["account_number"] == "1234-56-7890123"
    # 기본 계좌가 이미 있으면 여행 안의 저장이 덮어쓰지 않는다.
    client.put(f"/api/trips/{body2['trip_id']}/members/{ids2['나래']}/payout", headers=b, json={"bank": "테스트은행", "account_number": "1000-00-436640", "account_holder": "김가명"})
    assert client.get("/api/me", headers=b).json()["user"]["payout"]["account_number"] == "1000-00-785112"


def supabase_client(**flags):
    fake = FakePostgrest(**flags)
    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=fake.transport())
    return TestClient(create_app(Settings(_env_file=None, repo="memory"), repo, MemoryAuth())), fake


def test_supabase_member_payout_and_same_keys():
    client, fake = supabase_client()
    sent = []
    original = fake._post_members
    fake._post_members = lambda params, body: (sent.append(body), original(params, body))[1]
    body = client.post("/api/trips", json=TRIP).json()
    [rows] = sent
    assert len({frozenset(r) for r in rows}) == 1
    assert [r["payout"] is not None for r in rows] == [True, False, False]
    admin = {"x-trip-token": body["admin_token"]}
    ids, _ = nara_receives(client, body["trip_id"], admin)
    fake.requests.clear()
    view = client.put(f"/api/trips/{body['trip_id']}/members/{ids['나래']}/payout", headers=admin, json=NARAE).json()
    assert fake.requests == [("GET", "/trips"), ("PATCH", "/members")]
    assert client.get(f"/api/trips/{body['trip_id']}", headers=admin).json() == view
    assert next(t["pay"] for t in view["transfers"] if t["to_member_id"] == ids["나래"])["account_holder"] == "이나래"


def test_db_without_004_keeps_leader_payout():
    client, fake = supabase_client(member_payout=False)
    sent = []
    original = fake._post_members
    fake._post_members = lambda params, body: (sent.append(body), original(params, body))[1]
    body = client.post("/api/trips", json=TRIP).json()
    assert all("payout" not in r for r in sent[0])
    admin = {"x-trip-token": body["admin_token"]}
    ids, view = nara_receives(client, body["trip_id"], admin)
    assert view["members"][0]["payout"]["account_number"] == "1234-56-7890123"
    to_leader = [t for t in view["transfers"] if t["to_member_id"] == ids["가람"]]
    assert all(t["pay"]["account_number"] == "1234567890123" for t in to_leader)
    # 사람별 계좌 저장만 503이고, 총무 계좌 바꾸기는 trips.payout으로 된다.
    response = client.put(f"/api/trips/{body['trip_id']}/members/{ids['나래']}/payout", headers=admin, json=NARAE)
    assert (response.status_code, response.json()["error_code"]) == (503, "ACCOUNTS_NOT_READY")
    view = client.patch(f"/api/trips/{body['trip_id']}/payout", headers=admin, json={"bank": "테스트은행", "account_number": "1000-00-526683", "account_holder": "홍가람"}).json()
    assert view["trip"]["payout"]["account_number"] == "1000-00-526683" and view["members"][0]["payout"]["account_number"] == "1000-00-526683"
    session = client.app.state.auth.signup("a@example.com", "password-1", "가")
    bearer = {"Authorization": f"Bearer {session.access_token}"}
    assert client.put("/api/me/payout", headers=bearer, json={"bank": "테스트은행", "account_number": "1000-00-526683", "account_holder": "홍가람"}).json()["error_code"] == "ACCOUNTS_NOT_READY"
