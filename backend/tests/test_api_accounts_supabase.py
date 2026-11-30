"""Supabase Auth 호출 모양(가짜 전송)과 003을 실행하지 않은 DB에서의 동작(가짜 PostgREST)."""

import json
import logging

import httpx
import pytest
from fake_postgrest import FakePostgrest
from fastapi.testclient import TestClient
from test_api_util import TRIP

from app.config import Settings
from app.errors import AppError
from app.identity import MemoryAuth, SupabaseAuth
from app.main import create_app
from app.repo.supabase import SupabaseRepo

USER = {"id": "u-1", "email": "garam@example.com", "user_metadata": {"display_name": "가람"}}
SESSION = {"access_token": "acc-123", "refresh_token": "ref-456", "expires_in": 3600, "user": USER}


class FakeAuth:
    def __init__(self, responses):
        self.responses = responses
        self.requests: list[httpx.Request] = []

    def __call__(self, request):
        self.requests.append(request)
        return self.responses[(request.method, request.url.path, request.url.params.get("grant_type"))]


def auth_with(responses):
    fake = FakeAuth(responses)
    return SupabaseAuth("https://demo.supabase.co/", "service-key", transport=httpx.MockTransport(fake)), fake


def test_signup_request_shape():
    auth, fake = auth_with({
        ("POST", "/auth/v1/admin/users", None): httpx.Response(200, json=USER),
        ("POST", "/auth/v1/token", "password"): httpx.Response(200, json=SESSION),
    })
    session = auth.signup("garam@example.com", "password-1", "가람")
    create, token = fake.requests
    assert create.headers["apikey"] == "service-key"
    assert create.headers["authorization"] == "Bearer service-key"
    assert json.loads(create.content) == {
        "email": "garam@example.com", "password": "password-1", "email_confirm": True,
        "user_metadata": {"display_name": "가람"},
    }
    assert token.headers["apikey"] == "service-key" and "authorization" not in token.headers
    assert json.loads(token.content) == {"email": "garam@example.com", "password": "password-1"}
    assert session.user.display_name == "가람" and session.access_token == "acc-123"
    assert "acc-123" not in repr(session)


def test_signup_email_taken_and_login_failures():
    auth, _ = auth_with({
        ("POST", "/auth/v1/admin/users", None): httpx.Response(422, json={"error_code": "email_exists"}),
        ("POST", "/auth/v1/token", "password"): httpx.Response(400, json={"error": "invalid_grant"}),
        ("POST", "/auth/v1/token", "refresh_token"): httpx.Response(400, json={"error": "invalid_grant"}),
    })
    for call, code in [
        (lambda: auth.signup("garam@example.com", "password-1", "가람"), "EMAIL_TAKEN"),
        (lambda: auth.login("garam@example.com", "password-1"), "INVALID_CREDENTIALS"),
        (lambda: auth.refresh("ref-456"), "SESSION_EXPIRED"),
    ]:
        with pytest.raises(AppError) as info:
            call()
        assert info.value.error_code == code


def test_refresh_request_shape():
    auth, fake = auth_with({("POST", "/auth/v1/token", "refresh_token"): httpx.Response(200, json=SESSION)})
    auth.refresh("ref-456")
    assert json.loads(fake.requests[0].content) == {"refresh_token": "ref-456"}


def test_verify_uses_bearer_and_caches():
    auth, fake = auth_with({("GET", "/auth/v1/user", None): httpx.Response(200, json=USER)})
    assert auth.verify("acc-123").id == "u-1"
    assert auth.verify("acc-123").email == "garam@example.com"
    [request] = fake.requests
    assert request.headers["authorization"] == "Bearer acc-123" and request.headers["apikey"] == "service-key"


def test_verify_expired():
    auth, _ = auth_with({("GET", "/auth/v1/user", None): httpx.Response(401, json={})})
    with pytest.raises(AppError) as info:
        auth.verify("old")
    assert info.value.error_code == "SESSION_EXPIRED"


def test_network_error_hides_secrets(caplog):
    caplog.set_level(logging.DEBUG)

    def down(request):
        raise httpx.ConnectError("connect failed", request=request)

    auth = SupabaseAuth("https://demo.supabase.co", "service-key", transport=httpx.MockTransport(down))
    with pytest.raises(AppError) as info:
        auth.login("garam@example.com", "very-secret-pw")
    assert info.value.status_code == 503
    assert info.value.__cause__ is None and info.value.__suppress_context__
    text = repr(info.value) + str(info.value) + info.value.message + caplog.text
    assert "very-secret-pw" not in text and "service-key" not in text


@pytest.fixture
def no_accounts_app():
    """003을 실행하지 않은 DB."""
    fake = FakePostgrest(accounts=False)
    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=fake.transport())
    client = TestClient(create_app(Settings(_env_file=None, repo="memory"), repo, MemoryAuth()))
    return client, fake


def test_old_db_keeps_link_flow_working(no_accounts_app):
    client, fake = no_accounts_app
    body = client.post("/api/trips", json=TRIP).json()
    admin = {"x-trip-token": body["admin_token"]}
    view = client.get(f"/api/trips/{body['trip_id']}", headers=admin).json()
    assert view["trip"]["owned"] is False
    ids = {m["name"]: m["id"] for m in view["members"]}
    client.post(f"/api/trips/{body['trip_id']}/expenses", headers=admin,
                json={"merchant_name": "편의점", "amount": 9000, "payer_member_id": ids["가람"]})
    view = client.post(f"/api/trips/{body['trip_id']}/finalize", headers=admin).json()
    assert view["trip"]["status"] == "finalized"
    sent = client.post(f"/api/trips/{body['trip_id']}/transfers/{view['transfers'][0]['id']}/sent",
                       headers={"x-trip-token": body["share_token"]}, json={"sent": True})
    assert sent.status_code == 200
    # 열이 없다는 오류를 한 번 받은 뒤에는 예전 조회만 쓴다.
    selects = [r for r in fake.requests if r == ("GET", "/trips")]
    assert len(selects) >= 3


def test_old_db_account_features_are_503(no_accounts_app):
    client, _ = no_accounts_app
    response = client.post("/api/auth/signup", json={"email": "a@example.com", "password": "password-1", "display_name": "가"})
    assert (response.status_code, response.json()["error_code"]) == (503, "ACCOUNTS_NOT_READY")
    auth = client.app.state.auth
    session = auth.signup("b@example.com", "password-1", "나")
    bearer = {"Authorization": f"Bearer {session.access_token}"}
    assert client.get("/api/me", headers=bearer).json()["error_code"] == "ACCOUNTS_NOT_READY"
    # 로그인한 채 만든 여행도 만들어진다(주인 기록만 빠진다).
    created = client.post("/api/trips", json=TRIP, headers=bearer)
    assert created.status_code == 201
    view = client.get(f"/api/trips/{created.json()['trip_id']}",
                      headers={"x-trip-token": created.json()["admin_token"]}).json()
    assert view["trip"]["owned"] is False


def test_supabase_account_queries():
    fake = FakePostgrest()
    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=fake.transport())

    class Recorder:
        def __init__(self):
            self.requests = []

        def __call__(self, request):
            self.requests.append(request)
            if request.method == "GET":
                return httpx.Response(200, json=[])
            return httpx.Response(204)

    rec = Recorder()
    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=httpx.MockTransport(rec))
    repo._accounts_ready = True
    repo.link_member("t1", "m1", "u1")
    unlink, link = rec.requests
    assert unlink.url.params["user_id"] == "eq.u1" and json.loads(unlink.content) == {"user_id": None}
    assert link.url.params["id"] == "eq.m1" and json.loads(link.content) == {"user_id": "u1"}
    rec.requests.clear()
    repo.user_trips("u1")
    members, trips = rec.requests
    assert members.url.params["user_id"] == "eq.u1"
    assert trips.url.params["or"] == "(owner_user_id.eq.u1)"
    assert "owner_user_id" in trips.url.params["select"] and trips.url.params["order"] == "created_at.desc"
    rec.requests.clear()
    repo.notifications("u1")
    assert "trips(name)" in rec.requests[0].url.params["select"]


def test_supabase_create_trip_links_me_with_same_keys():
    fake = FakePostgrest()
    sent: list[list[dict]] = []
    original = fake._post_members

    def capture(params, body):
        sent.append(body)
        return original(params, body)

    fake._post_members = capture
    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=fake.transport())
    client = TestClient(create_app(Settings(_env_file=None, repo="memory"), repo, MemoryAuth()))
    session = client.app.state.auth.signup("narae@example.com", "password-1", "나래")
    bearer = {"Authorization": f"Bearer {session.access_token}"}
    created = client.post("/api/trips", json={**TRIP, "me": "나래"}, headers=bearer)
    assert created.status_code == 201
    [rows] = sent
    assert len({frozenset(r) for r in rows}) == 1  # 한 번에 넣는 행들의 키가 모두 같다.
    assert {r["name"]: r["user_id"] for r in rows} == {"가람": None, "나래": session.user.id, "다온": None}
    view = client.get(f"/api/trips/{created.json()['trip_id']}", headers=bearer).json()
    assert view["trip"]["owned"] is True and view["role"] == "admin"
    assert view["my_member_id"] == next(m["id"] for m in view["members"] if m["name"] == "나래")
