"""API 테스트 공통 도구. 테스트는 들어 있지 않다."""

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.repo.memory import MemoryRepo

TRIP = {
    "name": "부산 1박 2일",
    "start_date": "2026-11-20",
    "end_date": "2026-11-22",
    "members": ["가람", "나래", "다온"],
    "leader": "가람",
    "payout": {"bank": "테스트은행", "account_number": "1234-56-7890123", "account_holder": "홍가람"},
}


def make_client(**overrides) -> TestClient:
    settings = Settings(_env_file=None, repo="memory", recognizer="mock", **overrides)
    return TestClient(create_app(settings, MemoryRepo()), raise_server_exceptions=False)


def new_trip(client: TestClient, **changes) -> tuple[str, dict, dict]:
    """(trip_id, 총무 헤더, 친구 헤더)."""
    body = client.post("/api/trips", json={**TRIP, **changes}).json()
    return (
        body["trip_id"],
        {"x-trip-token": body["admin_token"]},
        {"x-trip-token": body["share_token"]},
    )


def member_ids(client: TestClient, trip_id: str, headers: dict) -> dict[str, str]:
    view = client.get(f"/api/trips/{trip_id}", headers=headers).json()
    return {m["name"]: m["id"] for m in view["members"]}
