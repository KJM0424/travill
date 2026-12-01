"""처음 보는 사람의 검토(docs/review-first-look.md) 1, 2, 18, 19번."""

import pytest
from test_api_util import TRIP, make_client, member_ids, new_trip

INCOMPLETE = "계좌번호를 적었다면 은행과 예금주도 적어 주세요."


@pytest.fixture
def client():
    return make_client()


def signup(client, email, name):
    body = client.post("/api/auth/signup", json={"email": email, "password": "password-1", "display_name": name}).json()
    return {"Authorization": f"Bearer {body['access_token']}"}, body["user"]["id"]


# ---------- 1·2: 계좌번호만 있는 계좌 ----------


@pytest.mark.parametrize(
    "payout",
    [
        {"account_number": "1234-56-7890123"},
        {"bank": "테스트은행", "account_number": "1234-56-7890123"},
        {"account_number": "1234-56-7890123", "account_holder": "홍가람"},
        {"account_number": "1234-56-7890123", "toss_id": "garam"},  # 토스 아이디는 버려지므로 계좌번호만 남는다
    ],
)
def test_account_number_needs_bank_and_holder_everywhere(client, payout):
    response = client.post("/api/trips", json={**TRIP, "payout": payout})
    assert (response.status_code, response.json()) == (422, {"error_code": "INVALID_REQUEST", "message": INCOMPLETE})
    trip_id, admin, member = new_trip(client)
    ids = member_ids(client, trip_id, admin)
    for method, url, headers in [
        ("patch", f"/api/trips/{trip_id}/payout", admin),
        ("put", f"/api/trips/{trip_id}/members/{ids['나래']}/payout", member),
    ]:
        response = getattr(client, method)(url, headers=headers, json=payout)
        assert (response.status_code, response.json()["message"]) == (422, INCOMPLETE)
    bearer, _ = signup(client, "garam@example.com", "가람")
    response = client.put("/api/me/payout", headers=bearer, json=payout)
    assert (response.status_code, response.json()["message"]) == (422, INCOMPLETE)


@pytest.mark.parametrize("payout", [{"toss_id": "garam"}, {}, {"bank": "테스트은행"}, TRIP["payout"]])
def test_full_and_empty_payouts_are_fine(client, payout):
    assert client.post("/api/trips", json={**TRIP, "payout": payout}).status_code == 201
    trip_id, admin, _ = new_trip(client)
    assert client.patch(f"/api/trips/{trip_id}/payout", headers=admin, json=payout).status_code == 200
    bearer, _ = signup(client, f"u{len(payout)}@example.com", "가람")
    assert client.put("/api/me/payout", headers=bearer, json=payout).status_code == 200


def _finalized_to_leader(client, payout):
    """이미 저장된 계좌(검사 전에 들어간 불완전한 값 포함)로 가람이 받는 송금을 만든다."""
    trip_id, admin, _ = new_trip(client, payout=None)
    ids = member_ids(client, trip_id, admin)
    client.app.state.repo.set_member_payout(trip_id, ids["가람"], payout, True)
    client.post(f"/api/trips/{trip_id}/expenses", headers=admin,
                json={"merchant_name": "횟집", "amount": 30000, "payer_member_id": ids["가람"]})
    return client.post(f"/api/trips/{trip_id}/finalize", headers=admin).json()


def test_copy_text_keeps_account_number_without_bank(client):
    view = _finalized_to_leader(client, {"account_number": "1234-56-7890123"})
    pay = view["transfers"][0]["pay"]
    assert pay["copy_text"] == "1234567890123 10000원"
    assert pay["account_number"] == "1234567890123"


def test_copy_text_full_and_old_toss_only(client):
    assert _finalized_to_leader(client, TRIP["payout"])["transfers"][0]["pay"]["copy_text"] == "테스트은행 1234567890123 10000원"
    # 예전에 저장된 토스 아이디만 있는 계좌는 받을 계좌가 없는 것과 같다.
    assert _finalized_to_leader(client, {"toss_id": "garam"})["transfers"][0]["pay"] is None


@pytest.mark.parametrize(
    "payout,expected",
    [
        ({"account_number": "1234567890"}, False),
        ({"bank": "테스트은행"}, False),
        ({"bank": "테스트은행", "account_number": "1234567890"}, False),
        ({"bank": "테스트은행", "account_number": "1234567890", "account_holder": "이나래"}, True),
        ({"toss_id": "narae"}, False),
        (None, False),
    ],
)
def test_friend_has_payout_needs_bank_number_and_holder(client, payout, expected):
    a, _ = signup(client, "garam@example.com", "가람")
    _, b_id = signup(client, "narae@example.com", "나래")
    client.app.state.repo.set_profile_payout(b_id, payout)
    [friend] = client.post("/api/me/friends", headers=a, json={"email": "narae@example.com"}).json()
    assert friend["has_payout"] is expected


# ---------- 18: 처음 넣은 계좌는 "바뀌었어요" 알림이 아니다 ----------


@pytest.fixture
def finalized(client):
    """가람(주인), 다온(계정 연결, 나래에게 보낼 사람). 나래는 계정에 묶이지 않음."""
    a, _ = signup(client, "garam@example.com", "가람")
    c, _ = signup(client, "daon@example.com", "다온")
    body = client.post("/api/trips", json=TRIP, headers=a).json()
    ids = member_ids(client, body["trip_id"], a)
    client.post(f"/api/trips/{body['trip_id']}/invites", headers=a, json={"member_id": ids["다온"], "email": "daon@example.com"})
    client.post(f"/api/trips/{body['trip_id']}/expenses", headers=a,
                json={"merchant_name": "횟집", "amount": 30000, "payer_member_id": ids["나래"]})
    client.post(f"/api/trips/{body['trip_id']}/finalize", headers=a)
    url = f"/api/trips/{body['trip_id']}/members/{ids['나래']}/payout"
    return url, {"x-trip-token": body["share_token"]}, a, c


def changed(client, headers):
    return [n for n in client.get("/api/me/notifications", headers=headers).json() if n["kind"] == "payout_changed"]


NARAE = {"bank": "테스트은행", "account_number": "9999-11-222333", "account_holder": "이나래"}


def test_first_payout_after_finalize_makes_no_notification(client, finalized):
    url, share, a, c = finalized
    assert client.put(url, headers=share, json=NARAE).status_code == 200
    assert changed(client, a) == [] and changed(client, c) == []


def test_changing_bank_or_number_notifies(client, finalized):
    url, share, a, c = finalized
    client.put(url, headers=share, json=NARAE)
    client.put(url, headers=share, json={**NARAE, "account_number": "9999-11-000000"})
    assert len(changed(client, c)) == 1 and len(changed(client, a)) == 1
    client.put(url, headers=share, json={**NARAE, "account_number": "9999-11-000000", "bank": "다른은행"})
    assert len(changed(client, c)) == 2


def test_same_account_or_holder_change_makes_no_notification(client, finalized):
    url, share, a, c = finalized
    client.put(url, headers=share, json=NARAE)
    client.put(url, headers=share, json=NARAE)
    client.put(url, headers=share, json={**NARAE, "account_holder": "이나래2", "toss_id": "narae"})
    assert changed(client, c) == []


# ---------- 19: 이미 친구면 200, 새로 등록하면 201 ----------


def test_add_friend_status_codes(client):
    a, _ = signup(client, "garam@example.com", "가람")
    signup(client, "narae@example.com", "나래")
    first = client.post("/api/me/friends", headers=a, json={"email": "narae@example.com"})
    again = client.post("/api/me/friends", headers=a, json={"email": "NARAE@example.com"})
    assert (first.status_code, again.status_code) == (201, 200)
    assert first.json() == again.json() and len(again.json()) == 1


def test_incomplete_member_payout_is_replaced_by_usable_default(client):
    a, _ = signup(client, "garam@example.com", "가람")
    b, b_id = signup(client, "narae@example.com", "나래")
    client.put("/api/me/payout", headers=b, json={"bank": "테스트은행", "account_number": "1000-00-785112", "account_holder": "이나래"})
    body = client.post("/api/trips", json=TRIP, headers=a).json()
    ids = member_ids(client, body["trip_id"], a)
    # 검사 전에 저장된 계좌번호만 있는 계좌
    client.app.state.repo.set_member_payout(body["trip_id"], ids["나래"], {"account_number": "1234567890"}, False)
    view = client.post(f"/api/trips/{body['trip_id']}/invites", headers=a,
                       json={"member_id": ids["나래"], "email": "narae@example.com"}).json()
    assert {m["name"]: m["payout"] for m in view["members"]}["나래"]["account_number"] == "1000-00-785112"


def test_unusable_default_is_filled_by_trip_payout(client):
    a, _ = signup(client, "garam@example.com", "가람")
    b, b_id = signup(client, "narae@example.com", "나래")
    client.app.state.repo.set_profile_payout(b_id, {"bank": "테스트은행"})
    body = client.post("/api/trips", json=TRIP, headers=a).json()
    ids = member_ids(client, body["trip_id"], a)
    client.post(f"/api/trips/{body['trip_id']}/invites", headers=a, json={"member_id": ids["나래"], "email": "narae@example.com"})
    client.put(f"/api/trips/{body['trip_id']}/members/{ids['나래']}/payout", headers=b, json={"bank": "테스트은행", "account_number": "1000-00-785112", "account_holder": "이나래"})
    assert client.get("/api/me", headers=b).json()["user"]["payout"]["account_number"] == "1000-00-785112"
