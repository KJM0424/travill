"""계정에 묶인 일행의 받을 계좌 잠금, 확정 뒤 바뀜 알림, updated_at."""

from datetime import datetime

import pytest
from test_api_util import TRIP, make_client


@pytest.fixture
def client():
    return make_client()


def signup(client, email, name):
    body = client.post("/api/auth/signup", json={"email": email, "password": "password-1", "display_name": name}).json()
    return {"Authorization": f"Bearer {body['access_token']}"}


@pytest.fixture
def trip(client):
    """가람(주인, 총무), 나래(계정 연결), 다온(연결 안 됨). 나래가 받는 송금이 있다."""
    a = signup(client, "garam@example.com", "가람")
    b = signup(client, "narae@example.com", "나래")
    c = signup(client, "daon@example.com", "다온")
    body = client.post("/api/trips", json=TRIP, headers=a).json()
    view = client.get(f"/api/trips/{body['trip_id']}", headers=a).json()
    ids = {m["name"]: m["id"] for m in view["members"]}
    client.post(f"/api/trips/{body['trip_id']}/invites", headers=a, json={"member_id": ids["나래"], "email": "narae@example.com"})
    client.post(f"/api/trips/{body['trip_id']}/expenses", headers=a,
                json={"merchant_name": "횟집", "amount": 30000, "payer_member_id": ids["나래"]})
    share = {"x-trip-token": body["share_token"]}
    return body["trip_id"], ids, a, b, c, share


def url(trip_id, member_id):
    return f"/api/trips/{trip_id}/members/{member_id}/payout"


def test_linked_member_payout_is_locked(client, trip):
    trip_id, ids, a, b, c, share = trip
    for headers in (share, {**share, **c}):  # 친구 토큰, 친구 토큰 + 남의 계정
        response = client.put(url(trip_id, ids["나래"]), headers=headers, json={"bank": "테스트은행", "account_number": "1000-00-451742", "account_holder": "김가명"})
        assert (response.status_code, response.json()) == (403, {"error_code": "PAYOUT_LOCKED", "message": "본인만 바꿀 수 있어요."})
    # 본인(Bearer)과 총무는 된다.
    assert client.put(url(trip_id, ids["나래"]), headers=b, json={"bank": "테스트은행", "account_number": "1000-00-785112", "account_holder": "이나래"}).status_code == 200
    assert client.put(url(trip_id, ids["나래"]), headers=a, json={"bank": "테스트은행", "account_number": "1000-00-793430", "account_holder": "이나래"}).status_code == 200
    # 묶이지 않은 일행은 지금처럼 친구도 바꿀 수 있다.
    assert client.put(url(trip_id, ids["다온"]), headers=share, json={"bank": "테스트은행", "account_number": "1000-00-032936", "account_holder": "박다온"}).status_code == 200
    # 총무 일행(가람)도 계정에 묶여 있어 친구는 못 바꾼다.
    assert client.put(url(trip_id, ids["가람"]), headers=share, json={"bank": "테스트은행", "account_number": "1000-00-775611", "account_holder": "김가명"}).json()["error_code"] == "PAYOUT_LOCKED"


def test_updated_at_in_member_payout_and_pay(client, trip):
    trip_id, ids, a, b, c, share = trip
    view = client.put(url(trip_id, ids["나래"]), headers=b, json={"bank": "테스트은행", "account_number": "1000-00-785112", "account_holder": "이나래"}).json()
    stamp = {m["name"]: m["payout"] for m in view["members"]}["나래"]["updated_at"]
    assert datetime.fromisoformat(stamp).utcoffset().total_seconds() == 0
    pays = [t["pay"] for t in view["transfers"] if t["to_member_id"] == ids["나래"]]
    assert pays and all(p["updated_at"] == stamp for p in pays)


def test_old_payout_without_updated_at_is_null(client, trip):
    trip_id, ids, a, *_ = trip
    state = client.app.state.repo.get_state(trip_id)
    client.app.state.repo.set_member_payout(trip_id, ids["다온"], {"bank": "테스트은행", "account_number": "1234567890", "account_holder": "박다온"}, False)
    view = client.get(f"/api/trips/{trip_id}", headers=a).json()
    assert {m["name"]: m["payout"] for m in view["members"]}["다온"]["updated_at"] is None
    assert state is not None


def kinds(client, headers):
    return [(n["kind"], n["message"]) for n in client.get("/api/me/notifications", headers=headers).json()]


def test_payout_changed_notifies_after_finalize(client, trip):
    trip_id, ids, a, b, c, share = trip
    # 다온을 계정에 묶어 보내는 사람이 알림을 받게 한다.
    client.post(f"/api/trips/{trip_id}/invites", headers=a, json={"member_id": ids["다온"], "email": "daon@example.com"})
    # 확정 전에는 알림이 없다.
    client.put(url(trip_id, ids["나래"]), headers=b, json={"bank": "테스트은행", "account_number": "9999-11-000001", "account_holder": "이나래"})
    assert not [k for k in kinds(client, c) if k[0] == "payout_changed"]
    client.post(f"/api/trips/{trip_id}/finalize", headers=a)
    # 알림은 은행이나 계좌번호가 바뀔 때만 생긴다.
    client.put(url(trip_id, ids["나래"]), headers=b, json={"bank": "테스트은행", "account_number": "9999-11-000002", "account_holder": "이나래"})
    message = "나래님의 받을 계좌가 바뀌었어요. 보내기 전에 확인해 주세요"
    assert ("payout_changed", message) in kinds(client, c)  # 아직 안 보낸 사람
    assert ("payout_changed", message) in kinds(client, a)  # 주인(가람도 나래에게 보낸다)
    assert ("payout_changed", message) not in kinds(client, b)  # 자기 자신 제외
    # 보낸 뒤에는 그 사람에게 알리지 않는다.
    view = client.get(f"/api/trips/{trip_id}", headers=c).json()
    t = next(t for t in view["transfers"] if t["from_member_id"] == ids["다온"])
    client.post(f"/api/trips/{trip_id}/transfers/{t['id']}/sent", headers=c, json={"sent": True})
    client.post("/api/me/notifications/read", headers=c)
    client.put(url(trip_id, ids["나래"]), headers=b, json={"bank": "테스트은행", "account_number": "9999-11-000003", "account_holder": "이나래"})
    unread = [n for n in client.get("/api/me/notifications", headers=c).json() if not n["read"]]
    assert not [n for n in unread if n["kind"] == "payout_changed"]


def test_admin_change_makes_no_notification(client, trip):
    trip_id, ids, a, b, c, share = trip
    client.post(f"/api/trips/{trip_id}/finalize", headers=a)
    client.put(url(trip_id, ids["나래"]), headers=a, json={"bank": "테스트은행", "account_number": "1000-00-785112", "account_holder": "이나래"})
    assert not [k for k in kinds(client, b) if k[0] == "payout_changed"]


def test_token_member_change_on_unlinked_notifies_owner(client, trip):
    trip_id, ids, a, b, c, share = trip
    client.post(f"/api/trips/{trip_id}/finalize", headers=a)
    # 처음 넣은 계좌는 알리지 않고, 계좌번호를 바꾸면 알린다.
    client.put(url(trip_id, ids["다온"]), headers=share, json={"bank": "테스트은행", "account_number": "9999-11-000004", "account_holder": "박다온"})
    client.put(url(trip_id, ids["다온"]), headers=share, json={"bank": "테스트은행", "account_number": "9999-11-000005", "account_holder": "박다온"})
    assert ("payout_changed", "다온님의 받을 계좌가 바뀌었어요. 보내기 전에 확인해 주세요") in kinds(client, a)
