"""요청 한 번의 Supabase 왕복 수, 응답 뒤 작업, 시작 준비, 평가용 사진."""

from pathlib import Path

import httpx
import pytest
from fake_postgrest import FakePostgrest
from fastapi.testclient import TestClient
from test_api_util import TRIP

from app import service
from app.config import Settings
from app.main import create_app
from app.repo.supabase import SupabaseRepo
from app.schemas import CreateTripRequest
from app.warmup import warm_up
from core.image_utils import normalize_image
from core.schema import Receipt

PHOTOS = sorted((Path(__file__).resolve().parents[1] / "eval" / "images" / "photo").glob("p0*.png"))
RECEIPT = Receipt(
    doc_type="receipt", merchant_name="바다횟집", merchant_address=None, paid_at="2026-11-21T19:42",
    total_amount=96000, currency="KRW", category="food", items=[], warnings=[],
)


@pytest.fixture
def setup(monkeypatch):
    """가짜 PostgREST 위의 SupabaseRepo로 앱을 만들고 여행 하나를 넣어 둔다."""
    fake = FakePostgrest()
    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=fake.transport())
    client = TestClient(create_app(Settings(_env_file=None, repo="memory"), repo))
    created = service.create_trip(fake.db, CreateTripRequest(**TRIP))
    ids = [m.id for m in fake.db.get_state(created.trip_id).members]
    admin = {"x-trip-token": created.admin_token}
    member = {"x-trip-token": created.share_token}

    def recognize(raw, *, trip_id, request_id, client_ip, background=None):
        return RECEIPT

    monkeypatch.setattr("app.recognition.service.recognize_upload", recognize)
    fake.requests.clear()
    return fake, client, created.trip_id, admin, member, ids


def _expense(fake, client, trip_id, admin, ids):
    r = client.post(
        f"/api/trips/{trip_id}/expenses", headers=admin,
        json={"merchant_name": "편의점", "amount": 3000, "payer_member_id": ids[0]},
    )
    fake.requests.clear()
    return r.json()["expenses"][0]["id"]


def test_receipt_upload_takes_two_round_trips(setup):
    fake, client, trip_id, admin, _, ids = setup
    response = client.post(
        f"/api/trips/{trip_id}/receipts", headers=admin, files={"file": ("p.png", b"img", "image/png")}
    )
    assert response.status_code == 201
    # 예전: 여행 읽기, 결제 넣기, 참여자 넣기, 다시 읽기(그리고 인식 기록) = 5
    assert fake.requests == [("GET", "/trips"), ("POST", "/rpc/add_expenses")]
    [expense] = response.json()["expenses"]
    assert expense["participant_ids"] == ids
    # 응답은 다시 읽지 않고 만들었지만 저장된 내용과 같다.
    assert client.get(f"/api/trips/{trip_id}", headers=admin).json() == response.json()


def test_add_expense_takes_two_round_trips(setup):
    fake, client, trip_id, admin, _, ids = setup
    response = client.post(
        f"/api/trips/{trip_id}/expenses", headers=admin,
        json={"merchant_name": "편의점", "amount": 3000, "payer_member_id": ids[0]},
    )
    assert response.status_code == 201
    assert fake.requests == [("GET", "/trips"), ("POST", "/rpc/add_expenses")]
    assert client.get(f"/api/trips/{trip_id}", headers=admin).json() == response.json()


def test_participant_takes_two_round_trips(setup):
    fake, client, trip_id, admin, member, ids = setup
    expense_id = _expense(fake, client, trip_id, admin, ids)
    url = f"/api/trips/{trip_id}/expenses/{expense_id}/participants/{ids[2]}"
    response = client.put(url, headers=member, json={"joined": False})
    assert fake.requests == [("GET", "/trips"), ("DELETE", "/expense_participants")]
    assert response.json()["expenses"][0]["participant_ids"] == ids[:2]
    assert client.get(f"/api/trips/{trip_id}", headers=member).json() == response.json()


def test_patch_and_delete_do_not_read_again(setup):
    fake, client, trip_id, admin, _, ids = setup
    expense_id = _expense(fake, client, trip_id, admin, ids)
    url = f"/api/trips/{trip_id}/expenses/{expense_id}"
    response = client.patch(url, headers=admin, json={"amount": 9000, "participant_ids": ids[:2]})
    assert sorted(fake.requests) == sorted(
        [("GET", "/trips"), ("PATCH", "/expenses"), ("DELETE", "/expense_participants"), ("POST", "/expense_participants")]
    )
    assert client.get(f"/api/trips/{trip_id}", headers=admin).json() == response.json()
    fake.requests.clear()
    client.delete(url, headers=admin)
    assert fake.requests == [("GET", "/trips"), ("DELETE", "/expenses")]


def test_finalize_sent_reopen_do_not_read_again(setup):
    fake, client, trip_id, admin, member, ids = setup
    _expense(fake, client, trip_id, admin, ids)
    view = client.post(f"/api/trips/{trip_id}/finalize", headers=admin).json()
    assert fake.requests == [("GET", "/trips"), ("POST", "/rpc/finalize_trip")]
    assert client.get(f"/api/trips/{trip_id}", headers=admin).json() == view
    fake.requests.clear()
    view = client.post(
        f"/api/trips/{trip_id}/transfers/{view['transfers'][0]['id']}/sent", headers=member, json={"sent": True}
    ).json()
    assert fake.requests == [("GET", "/trips"), ("PATCH", "/transfers")]
    assert client.get(f"/api/trips/{trip_id}", headers=member).json() == view
    fake.requests.clear()
    view = client.post(f"/api/trips/{trip_id}/reopen", headers=admin).json()
    assert fake.requests == [("GET", "/trips"), ("POST", "/rpc/reopen_trip")]
    assert client.get(f"/api/trips/{trip_id}", headers=admin).json() == view


def test_share_token_rotation_on_supabase(setup):
    fake, client, trip_id, admin, member, _ = setup
    response = client.post(f"/api/trips/{trip_id}/share-token", headers=admin)
    assert fake.requests == [("GET", "/trips"), ("PATCH", "/trips")]
    new = {"x-trip-token": response.json()["share_token"]}
    assert client.get(f"/api/trips/{trip_id}", headers=new).json()["role"] == "member"
    assert client.get(f"/api/trips/{trip_id}", headers=member).status_code == 404


def test_recognition_log_is_written_after_response_without_bytes(monkeypatch):
    from fastapi import BackgroundTasks

    from app.recognition import service as recognition

    written: list[dict] = []
    monkeypatch.setattr(recognition.audit, "write", lambda row, settings: written.append(row))
    monkeypatch.setattr(recognition, "get_settings", lambda: Settings(_env_file=None, repo="memory", recognizer="mock"))
    monkeypatch.setattr(recognition, "get_recognizer", lambda: type("R", (), {"recognize": lambda self, i, v: RECEIPT})())
    tasks = BackgroundTasks()
    raw = PHOTOS[0].read_bytes()
    recognition.recognize_upload(raw, trip_id="t", request_id="r", client_ip="1.2.3.4", background=tasks)
    assert written == []  # 응답 전에는 쓰지 않는다.
    [task] = tasks.tasks
    row = task.args[0]
    assert all(not isinstance(v, bytes | bytearray) for v in row.values())
    assert row["image_bytes"] == len(raw) and row["outcome"] == "ok" and len(row["image_hmac"]) == 64


def test_warm_up_prepares_without_claude_call(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr("app.recognition.service.get_recognizer", lambda: calls.append("recognizer"))
    fake = FakePostgrest()
    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=fake.transport())
    took = warm_up(Settings(_env_file=None, repo="memory"), repo)
    assert set(took) == {"recognizer", "receipt_schema", "prompt", "image", "repo"}
    assert calls == ["recognizer"]
    assert fake.requests == [("GET", "/trips")]


def test_warm_up_survives_failures(monkeypatch):
    def broken():
        raise RuntimeError("no key")

    monkeypatch.setattr("app.recognition.service.get_recognizer", broken)

    def down(request):
        raise httpx.ConnectError("down", request=request)

    repo = SupabaseRepo("https://fake.supabase.co", "k", transport=httpx.MockTransport(down))
    assert "repo" in warm_up(Settings(_env_file=None, repo="memory"), repo)


def test_lifespan_runs_warm_up(monkeypatch):
    seen = []
    monkeypatch.setattr("app.main.warm_up", lambda settings, repo: seen.append(settings.repo))
    with TestClient(create_app(Settings(_env_file=None, repo="memory"))) as client:
        assert client.get("/health").status_code == 200
    assert seen == ["memory"]


@pytest.mark.parametrize("path", PHOTOS, ids=lambda p: p.name)
def test_eval_photos_fit_limits_and_normalize(path):
    raw = path.read_bytes()
    assert len(raw) <= 10 * 1024 * 1024
    image = normalize_image(raw)
    assert image[:2] == b"\xff\xd8"  # JPEG


def test_five_eval_photos_exist():
    assert [p.name for p in PHOTOS] == ["p01.png", "p02.png", "p03.png", "p04.png", "p05.png"]
