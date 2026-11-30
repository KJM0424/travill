"""계정 기능(docs/design-accounts.md)을 메모리 저장소와 메모리 인증으로."""

import logging

import pytest
from test_api_util import TRIP, make_client, new_trip


@pytest.fixture
def client():
    return make_client()


def signup(client, email="garam@example.com", name="가람", password="password-1"):
    response = client.post("/api/auth/signup", json={"email": email, "password": password, "display_name": name})
    assert response.status_code == 201, response.text
    body = response.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, body


def owned_trip(client, headers, **changes):
    body = client.post("/api/trips", json={**TRIP, **changes}, headers=headers).json()
    view = client.get(f"/api/trips/{body['trip_id']}", headers=headers).json()
    return body, view, {m["name"]: m["id"] for m in view["members"]}


# ---------- 2장 인증 ----------


def test_signup_login_refresh_me(client):
    headers, body = signup(client, email="  GaRam@Example.com ")
    assert body["user"]["email"] == "garam@example.com"
    assert body["user"]["display_name"] == "가람"
    assert body["expires_in"] > 0
    me = client.get("/api/me", headers=headers).json()
    assert me == {"user": body["user"], "unread": 0, "trips": []}
    login = client.post("/api/auth/login", json={"email": "GARAM@example.com", "password": "password-1"})
    assert login.status_code == 200
    refreshed = client.post("/api/auth/refresh", json={"refresh_token": login.json()["refresh_token"]})
    assert refreshed.status_code == 200
    again = client.post("/api/auth/refresh", json={"refresh_token": login.json()["refresh_token"]})
    assert (again.status_code, again.json()["error_code"]) == (401, "SESSION_EXPIRED")


@pytest.mark.parametrize(
    "payload",
    [
        {"email": "a@example.com", "password": "short", "display_name": "가람"},
        {"email": "a@example.com", "password": "x" * 73, "display_name": "가람"},
        {"email": "not-an-email", "password": "password-1", "display_name": "가람"},
        {"email": "a@example.com", "password": "password-1", "display_name": " "},
        {"email": "a@example.com", "password": "password-1", "display_name": "가" * 21},
    ],
)
def test_signup_validation(client, payload):
    response = client.post("/api/auth/signup", json=payload)
    assert (response.status_code, response.json()["error_code"]) == (422, "INVALID_REQUEST")
    assert payload["password"] not in response.text


def test_email_taken_and_bad_login(client):
    signup(client)
    taken = client.post("/api/auth/signup", json={"email": "garam@example.com", "password": "password-2", "display_name": "x"})
    assert (taken.status_code, taken.json()["error_code"]) == (409, "EMAIL_TAKEN")
    bad = client.post("/api/auth/login", json={"email": "garam@example.com", "password": "wrong-pass"})
    assert (bad.status_code, bad.json()["error_code"]) == (401, "INVALID_CREDENTIALS")


@pytest.mark.parametrize("value", ["Bearer nope", "Basic abc", "Bearer "])
def test_bad_bearer_is_401(client, value):
    response = client.get("/api/me", headers={"Authorization": value})
    assert (response.status_code, response.json()["error_code"]) == (401, "SESSION_EXPIRED")


def test_me_requires_login(client):
    assert client.get("/api/me").json()["error_code"] == "SESSION_EXPIRED"


def test_login_rate_limited(client):
    codes = [
        client.post("/api/auth/login", json={"email": "x@example.com", "password": "password-1"}).status_code
        for _ in range(11)
    ]
    assert codes[:10] == [401] * 10 and codes[10] == 429


def test_password_and_tokens_never_logged(client, caplog):
    caplog.set_level(logging.DEBUG)
    headers, body = signup(client, password="secret-password-9")
    client.post("/api/auth/login", json={"email": "garam@example.com", "password": "secret-password-9"})
    client.post("/api/auth/login", json={"email": "garam@example.com", "password": "wrong-secret-77"})
    client.get("/api/me", headers=headers)
    for secret in ("secret-password-9", "wrong-secret-77", body["access_token"], body["refresh_token"]):
        assert secret not in caplog.text
    state_text = repr(client.app.state.repo.__dict__)
    assert "secret-password-9" not in state_text and body["access_token"] not in state_text


# ---------- 3장 여행과 계정 ----------


def test_create_trip_with_bearer_records_owner(client):
    headers, user = signup(client)
    body, view, ids = owned_trip(client, headers)
    assert set(body) == {"trip_id", "admin_token", "share_token"}
    assert view["role"] == "admin" and view["trip"]["owned"] is True
    assert view["my_member_id"] == ids["가람"]
    assert [m["linked"] for m in view["members"]] == [True, False, False]
    # 링크도 그대로 된다.
    by_token = client.get(f"/api/trips/{body['trip_id']}", headers={"x-trip-token": body["share_token"]}).json()
    assert by_token["role"] == "member" and by_token["my_member_id"] is None
    me = client.get("/api/me", headers=headers).json()
    assert [(t["trip_id"], t["role"], t["member_name"]) for t in me["trips"]] == [(body["trip_id"], "admin", "가람")]


def test_trip_without_login_is_unowned(client):
    trip_id, admin, _ = new_trip(client)
    view = client.get(f"/api/trips/{trip_id}", headers=admin).json()
    assert view["trip"]["owned"] is False and view["my_member_id"] is None
    assert all(m["linked"] is False for m in view["members"])


def test_bearer_of_stranger_is_404(client):
    headers, _ = signup(client)
    other, _ = signup(client, email="other@example.com", name="남")
    body, _, _ = owned_trip(client, headers)
    response = client.get(f"/api/trips/{body['trip_id']}", headers=other)
    assert (response.status_code, response.json()["error_code"]) == (404, "TRIP_NOT_FOUND")


def test_higher_role_wins(client):
    headers, _ = signup(client)
    body, _, _ = owned_trip(client, headers)
    both = {**headers, "x-trip-token": body["share_token"]}
    assert client.get(f"/api/trips/{body['trip_id']}", headers=both).json()["role"] == "admin"


def test_claim_admin_and_member(client):
    trip_id, admin, member = new_trip(client)
    a, _ = signup(client)
    b, _ = signup(client, email="narae@example.com", name="나래")
    c, _ = signup(client, email="daon@example.com", name="다온")
    view = client.post(f"/api/trips/{trip_id}/claim", headers={**a, **admin}).json()
    assert view["trip"]["owned"] is True and view["role"] == "admin"
    again = client.post(f"/api/trips/{trip_id}/claim", headers={**c, **admin})
    assert (again.status_code, again.json()["error_code"]) == (409, "ALREADY_OWNED")
    ids = {m["name"]: m["id"] for m in view["members"]}
    view = client.post(f"/api/trips/{trip_id}/claim", headers={**b, **member}, json={"member_id": ids["나래"]}).json()
    assert view["my_member_id"] == ids["나래"] and view["role"] == "member"
    taken = client.post(f"/api/trips/{trip_id}/claim", headers={**c, **member}, json={"member_id": ids["나래"]})
    assert (taken.status_code, taken.json()["error_code"]) == (409, "MEMBER_TAKEN")
    # 내가 이미 다른 일행에 묶여 있으면 옮긴다.
    view = client.post(f"/api/trips/{trip_id}/claim", headers={**b, **member}, json={"member_id": ids["다온"]}).json()
    assert view["my_member_id"] == ids["다온"]
    assert {m["name"]: m["linked"] for m in view["members"]} == {"가람": True, "나래": False, "다온": True}
    # 이제 토큰 없이 Bearer로만 연다.
    assert client.get(f"/api/trips/{trip_id}", headers=b).json()["role"] == "member"


def test_claim_needs_login_and_token(client):
    trip_id, admin, _ = new_trip(client)
    a, _ = signup(client)
    assert client.post(f"/api/trips/{trip_id}/claim", headers=admin).status_code == 401
    assert client.post(f"/api/trips/{trip_id}/claim", headers=a).status_code == 404
    response = client.post(f"/api/trips/{trip_id}/claim", headers={**a, "x-trip-token": "wrong"})
    assert response.status_code == 404


# ---------- 4장 송금 링크 ----------


def _finalized(client, headers):
    body, _, ids = owned_trip(client, headers)
    client.post(
        f"/api/trips/{body['trip_id']}/expenses", headers=headers,
        json={"merchant_name": "편의점", "amount": 9000, "payer_member_id": ids["가람"]},
    )
    view = client.post(f"/api/trips/{body['trip_id']}/finalize", headers=headers).json()
    return body, view, ids


def test_pay_links(client):
    headers, _ = signup(client)
    _, view, _ = _finalized(client, headers)
    link = view["transfers"][0]["pay_links"]["toss"]
    assert link.startswith("supertoss://send?amount=3000&bank=")
    assert "accountNo=1234567890123" in link and link.endswith("origin=qr")
    trip_id, admin, _ = new_trip(client, payout=None)
    ids = {m["name"]: m["id"] for m in client.get(f"/api/trips/{trip_id}", headers=admin).json()["members"]}
    view = client.post(
        f"/api/trips/{trip_id}/expenses", headers=admin,
        json={"merchant_name": "편의점", "amount": 9000, "payer_member_id": ids["가람"]},
    ).json()
    assert view["transfers"][0]["pay_links"] == {"toss": None, "toss_me": None}


# ---------- 초대와 contacts ----------


def test_invite_by_email_and_contacts(client):
    a, _ = signup(client)
    b, user_b = signup(client, email="narae@example.com", name="나래")
    c, user_c = signup(client, email="daon@example.com", name="다온")
    body, _, ids = owned_trip(client, a)
    url = f"/api/trips/{body['trip_id']}/invites"
    missing = client.post(url, headers=a, json={"member_id": ids["나래"], "email": "nobody@example.com"})
    assert (missing.status_code, missing.json()["error_code"]) == (404, "USER_NOT_FOUND")
    member = {"x-trip-token": body["share_token"]}
    assert client.post(url, headers=member, json={"member_id": ids["나래"], "email": "narae@example.com"}).status_code == 403
    view = client.post(url, headers=a, json={"member_id": ids["나래"], "email": "NARAE@example.com"}).json()
    assert {m["name"]: m["linked"] for m in view["members"]}["나래"] is True
    me_b = client.get("/api/me", headers=b).json()
    assert me_b["unread"] == 1 and me_b["trips"][0]["role"] == "member"
    [note] = client.get("/api/me/notifications", headers=b).json()
    assert note["kind"] == "invited" and note["message"] == f"가람님이 '{TRIP['name']}' 정산에 초대했어요"
    # 다른 계정에 묶인 일행은 다시 초대할 수 없다.
    taken = client.post(url, headers=a, json={"member_id": ids["나래"], "email": "daon@example.com"})
    assert taken.json()["error_code"] == "MEMBER_TAKEN"
    contacts = client.get("/api/me/contacts", headers=a).json()
    assert contacts == [{"user_id": user_b["user"]["id"], "display_name": "나래", "email_hint": "na***@example.com"}]
    # user_id 초대는 contacts에 있는 사람만.
    not_contact = client.post(url, headers=a, json={"member_id": ids["다온"], "user_id": user_c["user"]["id"]})
    assert not_contact.json()["error_code"] == "USER_NOT_FOUND"
    body2, _, ids2 = owned_trip(client, a, name="두 번째 여행")
    ok = client.post(
        f"/api/trips/{body2['trip_id']}/invites", headers=a, json={"member_id": ids2["나래"], "user_id": user_b["user"]["id"]}
    )
    assert ok.status_code == 200
    assert [t["name"] for t in client.get("/api/me", headers=b).json()["trips"]] == ["두 번째 여행", TRIP["name"]]


# ---------- 알림 ----------


def _linked_finalized(client):
    a, _ = signup(client)
    b, _ = signup(client, email="narae@example.com", name="나래")
    body, _, ids = owned_trip(client, a)
    client.post(f"/api/trips/{body['trip_id']}/invites", headers=a, json={"member_id": ids["나래"], "email": "narae@example.com"})
    client.post(
        f"/api/trips/{body['trip_id']}/expenses", headers=a,
        json={"merchant_name": "편의점", "amount": 9000, "payer_member_id": ids["가람"]},
    )
    view = client.post(f"/api/trips/{body['trip_id']}/finalize", headers=a).json()
    return a, b, body, view, ids


def kinds(client, headers):
    return [n["kind"] for n in client.get("/api/me/notifications", headers=headers).json()]


def test_status_and_sent_notifications(client):
    a, b, body, view, ids = _linked_finalized(client)
    assert kinds(client, b) == ["finalized", "invited"]
    assert kinds(client, a) == []  # 자기 자신에게는 만들지 않는다.
    by_name = {t["from_member_id"]: t["id"] for t in view["transfers"]}
    # 로그인하지 않은 친구가 토큰으로 "보냈어요" → 받는 사람(주인)에게 알림, 이름은 보내는 사람.
    client.post(
        f"/api/trips/{body['trip_id']}/transfers/{by_name[ids['다온']]}/sent",
        headers={"x-trip-token": body["share_token"]}, json={"sent": True},
    )
    [note] = client.get("/api/me/notifications", headers=a).json()
    assert note["kind"] == "sent" and note["message"] == "다온님이 3,000원을 보냈다고 표시했어요"
    # 같은 송금을 다시 보냄으로 표시해도 알림은 한 번.
    client.post(
        f"/api/trips/{body['trip_id']}/transfers/{by_name[ids['다온']]}/sent",
        headers={"x-trip-token": body["share_token"]}, json={"sent": True},
    )
    assert kinds(client, a) == ["sent"]
    client.post(f"/api/trips/{body['trip_id']}/reopen", headers=a)
    assert kinds(client, b)[0] == "reopened"
    assert client.post("/api/me/notifications/read", headers=b).json() == {}
    assert client.get("/api/me", headers=b).json()["unread"] == 0
    assert all(n["read"] for n in client.get("/api/me/notifications", headers=b).json())


def test_remind(client):
    a, b, body, view, ids = _linked_finalized(client)
    by_name = {t["from_member_id"]: t["id"] for t in view["transfers"]}
    url = f"/api/trips/{body['trip_id']}/transfers/{{}}/remind"
    response = client.post(url.format(by_name[ids["나래"]]), headers=a)
    assert (response.status_code, response.json()) == (200, {})
    [note, *_] = client.get("/api/me/notifications", headers=b).json()
    assert note["kind"] == "reminder" and note["message"] == f"'{TRIP['name']}' 정산에서 3,000원을 아직 보내지 않았어요"
    assert client.post(url.format(by_name[ids["나래"]]), headers=a).json()["error_code"] == "RATE_LIMITED"
    assert client.post(url.format(by_name[ids["다온"]]), headers=a).json()["error_code"] == "NOT_LINKED"
    assert client.post(url.format("nope"), headers=a).json()["error_code"] == "TRANSFER_NOT_FOUND"
    assert client.post(url.format(by_name[ids["나래"]]), headers=b).json()["error_code"] == "ADMIN_ONLY"
    me_b = client.get("/api/me", headers=b).json()["trips"][0]
    assert (me_b["pending_transfers"], me_b["diff"]) == (1, -3000)
    client.post(f"/api/trips/{body['trip_id']}/transfers/{by_name[ids['나래']]}/sent", headers=b, json={"sent": True})
    assert client.get("/api/me", headers=b).json()["trips"][0]["pending_transfers"] == 0
    assert client.post(url.format(by_name[ids["다온"]]), headers=a).status_code == 409


def test_notification_failure_does_not_fail_request(client, monkeypatch):
    a, b, body, view, ids = _linked_finalized(client)

    def boom(items):
        raise RuntimeError("db down")

    monkeypatch.setattr(client.app.state.repo, "add_notifications", boom)
    assert client.post(f"/api/trips/{body['trip_id']}/reopen", headers=a).status_code == 200


# ---------- POST /api/trips의 me ----------


def test_create_trip_links_me_instead_of_leader(client):
    headers, _ = signup(client, email="narae@example.com", name="나래")
    body, view, ids = owned_trip(client, headers, me="나래")
    assert view["role"] == "admin" and view["trip"]["owned"] is True
    assert view["my_member_id"] == ids["나래"]
    assert {m["name"]: m["linked"] for m in view["members"]} == {"가람": False, "나래": True, "다온": False}


def test_create_trip_me_not_in_members_is_422(client):
    headers, _ = signup(client)
    response = client.post("/api/trips", json={**TRIP, "me": "라온"}, headers=headers)
    assert response.status_code == 422
    assert response.json() == {"error_code": "INVALID_REQUEST", "message": "입력을 확인해 주세요."}


def test_create_trip_me_ignored_without_login(client):
    response = client.post("/api/trips", json={**TRIP, "me": "라온"})
    assert response.status_code == 201
