"""친구와 여행 만들기의 member_users (메모리, 가짜 PostgREST, 006 없는 DB)."""

import pytest
from fake_postgrest import FakePostgrest
from fastapi.testclient import TestClient
from test_api_util import TRIP, make_client

from app.config import Settings
from app.identity import MemoryAuth
from app.main import create_app
from app.repo.supabase import SupabaseRepo


def memory_client():
    return make_client()


def supabase_client(**flags):
    fake = FakePostgrest(**flags)
    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=fake.transport())
    return TestClient(create_app(Settings(_env_file=None, repo="memory"), repo, MemoryAuth()))


@pytest.fixture(params=["memory", "supabase"])
def client(request):
    return memory_client() if request.param == "memory" else supabase_client()


def signup(client, email, name):
    body = client.post("/api/auth/signup", json={"email": email, "password": "password-1", "display_name": name}).json()
    return {"Authorization": f"Bearer {body['access_token']}"}, body["user"]["id"]


def test_add_list_remove_friends(client):
    a, _ = signup(client, "garam@example.com", "가람")
    b, b_id = signup(client, "narae@example.com", "나래")
    c, c_id = signup(client, "daon@example.com", "다온")
    client.put("/api/me/payout", headers=c, json={"bank": "테스트은행", "account_number": "1000-00-032936", "account_holder": "박다온"})
    assert client.get("/api/me/friends", headers=a).json() == []
    response = client.post("/api/me/friends", headers=a, json={"email": "NARAE@example.com"})
    assert response.status_code == 201
    response = client.post("/api/me/friends", headers=a, json={"email": "daon@example.com"})
    assert [f["display_name"] for f in response.json()] == ["나래", "다온"]  # 이름순
    assert response.json()[1] == {"user_id": c_id, "display_name": "다온", "email_hint": "da***@example.com", "has_payout": True}
    assert response.json()[0]["has_payout"] is False
    # 상대 쪽에서도 친구이고 알림이 있다.
    assert [f["user_id"] for f in client.get("/api/me/friends", headers=b).json()] != []
    [note] = [n for n in client.get("/api/me/notifications", headers=b).json() if n["kind"] == "friend_added"]
    assert note["message"] == "가람님이 친구로 등록했어요" and note["trip_id"] is None
    # 이미 친구면 200으로 목록만, 알림은 다시 만들지 않는다.
    again = client.post("/api/me/friends", headers=a, json={"email": "narae@example.com"})
    assert again.status_code == 200 and len(again.json()) == 2
    assert len([n for n in client.get("/api/me/notifications", headers=b).json() if n["kind"] == "friend_added"]) == 1
    # 지우면 양쪽에서 사라진다.
    left = client.delete(f"/api/me/friends/{b_id}", headers=a)
    assert left.status_code == 200 and [f["display_name"] for f in left.json()] == ["다온"]
    assert client.get("/api/me/friends", headers=b).json() == []


def test_friend_errors(client):
    a, _ = signup(client, "garam@example.com", "가람")
    missing = client.post("/api/me/friends", headers=a, json={"email": "nobody@example.com"})
    assert missing.status_code == 404 and missing.json() == {
        "error_code": "USER_NOT_FOUND", "message": "가입한 계정이 없어요. 가입한 이메일인지 확인해 주세요"
    }
    assert client.post("/api/me/friends", headers=a, json={"email": "garam@example.com"}).json()["error_code"] == "SELF_FRIEND"
    assert client.get("/api/me/friends").json()["error_code"] == "SESSION_EXPIRED"


def test_friend_rate_limit():
    client = memory_client()
    a, _ = signup(client, "garam@example.com", "가람")
    codes = [client.post("/api/me/friends", headers=a, json={"email": "x@example.com"}).status_code for _ in range(11)]
    assert codes[:10] == [404] * 10 and codes[10] == 429


def test_create_trip_with_member_users(client):
    a, a_id = signup(client, "garam@example.com", "가람")
    b, b_id = signup(client, "narae@example.com", "나래")
    _, c_id = signup(client, "daon@example.com", "다온")
    client.put("/api/me/payout", headers=b, json={"bank": "테스트은행", "account_number": "1000-00-785112", "account_holder": "이나래"})
    client.post("/api/me/friends", headers=a, json={"email": "narae@example.com"})
    body = client.post("/api/trips", headers=a, json={**TRIP, "member_users": {"나래": b_id}}).json()
    view = client.get(f"/api/trips/{body['trip_id']}", headers=a).json()
    members = {m["name"]: m for m in view["members"]}
    assert members["나래"]["linked"] is True and members["나래"]["payout"]["account_number"] == "1000-00-785112"
    assert members["다온"]["linked"] is False
    # 나래는 링크 없이 Bearer로 보고, 초대 알림을 받는다.
    assert client.get(f"/api/trips/{body['trip_id']}", headers=b).json()["my_member_id"] == members["나래"]["id"]
    assert [n["kind"] for n in client.get("/api/me/notifications", headers=b).json()][0] == "invited"
    # 친구도 함께 갔던 사람도 아니면 422.
    bad = client.post("/api/trips", headers=a, json={**TRIP, "member_users": {"다온": c_id}})
    assert bad.status_code == 422 and bad.json()["message"] == "입력을 확인해 주세요."
    # 이번엔 나래가 함께 갔던 사람이 됐으니 친구를 지워도 된다. me와 함께 쓴다.
    client.delete(f"/api/me/friends/{b_id}", headers=a)
    ok = client.post("/api/trips", headers=a, json={**TRIP, "me": "다온", "member_users": {"가람 ": b_id}})
    assert ok.status_code == 201
    view = client.get(f"/api/trips/{ok.json()['trip_id']}", headers=a).json()
    assert {m["name"]: m["linked"] for m in view["members"]} == {"가람": True, "나래": False, "다온": True}


@pytest.mark.parametrize(
    "member_users",
    [{"라온": "B"}, {"나래": "B", "다온": "B"}, {"가람": "B"}, {"나래": "A"}],
)
def test_member_users_validation(member_users):
    client = memory_client()
    a, a_id = signup(client, "garam@example.com", "가람")
    _, b_id = signup(client, "narae@example.com", "나래")
    client.post("/api/me/friends", headers=a, json={"email": "narae@example.com"})
    users = {k: {"A": a_id, "B": b_id}[v] for k, v in member_users.items()}
    response = client.post("/api/trips", headers=a, json={**TRIP, "member_users": users})
    assert response.status_code == 422


def test_member_users_ignored_without_login():
    client = memory_client()
    response = client.post("/api/trips", json={**TRIP, "member_users": {"나래": "whatever"}})
    assert response.status_code == 201


def test_db_without_006():
    client = supabase_client(friends=False)
    a, _ = signup(client, "garam@example.com", "가람")
    b, b_id = signup(client, "narae@example.com", "나래")
    for response in (
        client.get("/api/me/friends", headers=a),
        client.post("/api/me/friends", headers=a, json={"email": "narae@example.com"}),
        client.delete(f"/api/me/friends/{b_id}", headers=a),
    ):
        assert (response.status_code, response.json()["error_code"]) == (503, "ACCOUNTS_NOT_READY")
    # member_users는 함께 갔던 사람만으로 검사한다.
    assert client.post("/api/trips", headers=a, json={**TRIP, "member_users": {"나래": b_id}}).status_code == 422
    first = client.post("/api/trips", headers=a, json=TRIP).json()
    view = client.get(f"/api/trips/{first['trip_id']}", headers=a).json()
    nara = next(m["id"] for m in view["members"] if m["name"] == "나래")
    client.post(f"/api/trips/{first['trip_id']}/invites", headers=a, json={"member_id": nara, "email": "narae@example.com"})
    assert client.post("/api/trips", headers=a, json={**TRIP, "member_users": {"나래": b_id}}).status_code == 201
    assert client.get("/api/me", headers=a).status_code == 200
