import pytest
from test_api_util import TRIP, make_client, member_ids, new_trip

from app.auth import hash_token


@pytest.fixture
def client():
    return make_client()


def test_health_and_request_id(client):
    response = client.get("/health")
    assert response.json() == {"status": "ok", "recognizer": "mock", "prompt_version": "v2"}
    assert response.headers["x-request-id"]


def test_unknown_path_is_404_not_found(client):
    response = client.get("/api/nope")
    assert response.status_code == 404
    assert response.json()["error_code"] == "NOT_FOUND"
    assert response.headers["x-request-id"]


def test_create_trip_returns_tokens_and_stores_hashes_only(client):
    response = client.post("/api/trips", json=TRIP)
    assert response.status_code == 201
    body = response.json()
    assert set(body) == {"trip_id", "admin_token", "share_token"}
    state = client.app.state.repo.get_state(body["trip_id"])
    assert state.trip.admin_token_hash == hash_token(body["admin_token"])
    assert body["admin_token"] not in repr(state)
    assert body["share_token"] not in repr(state)


def test_view_for_admin_and_member(client):
    trip_id, admin, member = new_trip(client)
    view = client.get(f"/api/trips/{trip_id}", headers=admin).json()
    assert view["role"] == "admin"
    assert [m["name"] for m in view["members"]] == ["가람", "나래", "다온"]
    assert view["trip"]["leader_member_id"] == view["members"][0]["id"]
    assert view["trip"]["status"] == "open"
    assert view["trip"]["is_demo"] is False
    assert view["trip"]["payout"]["account_number"] == "1234-56-7890123"
    assert view["expenses"] == []
    assert view["readiness_errors"] == ["결제 건이 없어요."]
    assert client.get(f"/api/trips/{trip_id}", headers=member).json()["role"] == "member"


@pytest.mark.parametrize(
    "headers", [{}, {"x-trip-token": "wrong"}],
)
def test_wrong_or_missing_token_is_404(client, headers):
    trip_id, _, _ = new_trip(client)
    response = client.get(f"/api/trips/{trip_id}", headers=headers)
    assert response.status_code == 404
    assert response.json()["error_code"] == "TRIP_NOT_FOUND"


def test_unknown_trip_and_bad_uuid_are_404(client):
    _, admin, _ = new_trip(client)
    for trip_id in ("00000000-0000-0000-0000-000000000000", "not-a-uuid"):
        response = client.get(f"/api/trips/{trip_id}", headers=admin)
        assert response.status_code == 404
        assert response.json()["error_code"] == "TRIP_NOT_FOUND"


def test_token_of_other_trip_is_404(client):
    trip_a, _, _ = new_trip(client)
    _, admin_b, _ = new_trip(client)
    assert client.get(f"/api/trips/{trip_a}", headers=admin_b).status_code == 404


@pytest.mark.parametrize(
    "changes,message",
    [
        ({"end_date": "2026-11-19"}, "오는 날이 가는 날보다 빨라요."),
        ({"members": ["가람", ""], "leader": "가람"}, "이름이 비어 있는 사람이 있어요."),
        ({"members": ["가람", "가람"]}, "입력을 확인해 주세요."),
        ({"leader": "라온"}, "입력을 확인해 주세요."),
        ({"members": ["가람"]}, "함께한 사람은 2명에서 12명까지예요."),
        ({"members": [f"사람{i}" for i in range(13)], "leader": "사람0"}, "함께한 사람은 2명에서 12명까지예요."),
        ({"payout": {"account_number": "abc"}}, "계좌번호는 숫자와 -로 8~16자리를 적어 주세요."),
        ({"name": "  "}, "여행 이름을 적어 주세요."),
    ],
)
def test_create_trip_validation(client, changes, message):
    response = client.post("/api/trips", json={**TRIP, **changes})
    assert response.status_code == 422
    assert response.json() == {"error_code": "INVALID_REQUEST", "message": message}


def test_malformed_body_is_422_without_input_echo(client):
    response = client.post("/api/trips", json={"name": "<script>", "start_date": "nope"})
    assert response.status_code == 422
    assert response.json() == {"error_code": "INVALID_REQUEST", "message": "입력을 확인해 주세요."}


def test_payout_is_optional_and_account_spaces_removed(client):
    trip_id, admin, _ = new_trip(client, payout=None)
    assert client.get(f"/api/trips/{trip_id}", headers=admin).json()["trip"]["payout"] is None
    trip_id, admin, _ = new_trip(client, payout={"bank": "테스트은행", "account_number": "1234 56 7890123", "account_holder": "홍가람"})
    payout = client.get(f"/api/trips/{trip_id}", headers=admin).json()["trip"]["payout"]
    assert payout == {"bank": "테스트은행", "account_number": "1234567890123", "account_holder": "홍가람", "toss_id": None}


def test_demo_trip_is_prepaid_copy(client):
    response = client.post("/api/demo-trip")
    assert response.status_code == 201
    body = response.json()
    view = client.get(f"/api/trips/{body['trip_id']}", headers={"x-trip-token": body["admin_token"]}).json()
    assert view["trip"]["is_demo"] is True
    assert len(view["expenses"]) > 0
    assert view["readiness_errors"] == []
    assert sum(b["diff"] for b in view["balances"]) == 0
    assert all(t["id"] is None and t["message"] for t in view["transfers"])
    # 두 번 만들면 서로 다른 여행이다.
    assert client.post("/api/demo-trip").json()["trip_id"] != body["trip_id"]


def test_unexpected_error_is_fixed_500(client, monkeypatch):
    trip_id, admin, _ = new_trip(client)

    def boom(*args, **kwargs):
        raise RuntimeError("secret input 010-1234-5678")

    monkeypatch.setattr("app.service.build_view", boom)
    response = client.get(f"/api/trips/{trip_id}", headers=admin)
    assert response.status_code == 500
    assert response.json()["error_code"] == "INTERNAL_ERROR"
    assert "secret" not in response.text
    assert response.headers["x-request-id"]


def test_cors_allows_web_origin():
    client = make_client(web_origins="https://travill.example")
    response = client.options(
        "/api/trips",
        headers={"origin": "https://travill.example", "access-control-request-method": "POST"},
    )
    assert response.headers["access-control-allow-origin"] == "https://travill.example"


def test_supabase_repo_requires_env():
    from app.config import Settings
    from app.main import create_app

    with pytest.raises(RuntimeError) as info:
        create_app(Settings(_env_file=None, repo="supabase", supabase_url="https://x.supabase.co"))
    assert "SUPABASE_SERVICE_ROLE_KEY" in str(info.value)
    assert "LOG_HMAC_KEY" in str(info.value)
    assert "x.supabase.co" not in str(info.value)


def test_member_ids_helper(client):
    trip_id, admin, _ = new_trip(client)
    assert list(member_ids(client, trip_id, admin)) == ["가람", "나래", "다온"]


def test_rotate_share_token(client):
    trip_id, admin, member = new_trip(client)
    response = client.post(f"/api/trips/{trip_id}/share-token", headers=admin)
    assert response.status_code == 200
    token = response.json()["share_token"]
    assert set(response.json()) == {"share_token"}
    new = {"x-trip-token": token}
    assert client.get(f"/api/trips/{trip_id}", headers=new).json()["role"] == "member"
    old = client.get(f"/api/trips/{trip_id}", headers=member)
    assert (old.status_code, old.json()["error_code"]) == (404, "TRIP_NOT_FOUND")
    assert client.get(f"/api/trips/{trip_id}", headers=admin).json()["role"] == "admin"
    state = client.app.state.repo.get_state(trip_id)
    assert token not in repr(state)
    assert state.trip.share_token_hash == hash_token(token)


def test_member_cannot_rotate_share_token(client):
    trip_id, _, member = new_trip(client)
    response = client.post(f"/api/trips/{trip_id}/share-token", headers=member)
    assert (response.status_code, response.json()["error_code"]) == (403, "ADMIN_ONLY")
    assert client.get(f"/api/trips/{trip_id}", headers=member).status_code == 200


def test_rotate_share_token_on_demo_trip(client):
    body = client.post("/api/demo-trip").json()
    url = f"/api/trips/{body['trip_id']}"
    response = client.post(f"{url}/share-token", headers={"x-trip-token": body["admin_token"]})
    assert response.status_code == 200
    assert client.get(url, headers={"x-trip-token": body["share_token"]}).status_code == 404
