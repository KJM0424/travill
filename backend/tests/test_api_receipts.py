from tempfile import SpooledTemporaryFile

import pytest
from test_api_util import make_client, member_ids, new_trip

from app.errors import AppError
from core.schema import Receipt


def receipt(**changes) -> Receipt:
    data = {
        "doc_type": "receipt",
        "merchant_name": "바다횟집",
        "merchant_address": None,
        "paid_at": "2026-11-21T19:42",
        "total_amount": 96000,
        "currency": "KRW",
        "category": "food",
        "items": [],
        "warnings": [],
    }
    return Receipt(**{**data, **changes})


class Calls(list):
    result: dict


@pytest.fixture
def calls(monkeypatch):
    calls = Calls()
    result = {"receipt": receipt()}

    def fake(raw: bytes, *, trip_id: str, request_id: str, client_ip: str, background=None) -> Receipt:
        calls.append(
            {"raw": raw, "trip_id": trip_id, "request_id": request_id, "client_ip": client_ip, "background": background}
        )
        value = result["receipt"]
        if isinstance(value, Exception):
            raise value
        return value

    monkeypatch.setattr("app.recognition.service.recognize_upload", fake)
    calls.result = result
    return calls


@pytest.fixture
def client():
    return make_client(log_hmac_key="test-key")


def upload(client, trip_id, headers, data=b"fake-image", **kwargs):
    return client.post(
        f"/api/trips/{trip_id}/receipts",
        files={"file": ("r.jpg", data, "image/jpeg")},
        headers=headers,
        **kwargs,
    )


def test_receipt_creates_ai_expense(client, calls):
    trip_id, admin, _ = new_trip(client)
    ids = member_ids(client, trip_id, admin)
    response = upload(client, trip_id, admin)
    assert response.status_code == 201
    [expense] = response.json()["expenses"]
    assert expense["source"] == "ai"
    assert expense["merchant_name"] == "바다횟집"
    assert expense["amount"] == 96000
    assert expense["paid_at"] == "2026-11-21T19:42:00"
    assert expense["time_known"] is True
    assert expense["payer_member_id"] == ids["가람"]
    assert expense["participant_ids"] == list(ids.values())
    assert expense["warnings"] == []
    [call] = calls
    assert call["raw"] == b"fake-image"
    assert call["trip_id"] == trip_id
    assert call["request_id"] == response.headers["x-request-id"]
    stored = client.app.state.repo.get_state(trip_id).expenses[0]
    assert stored.image_hash and stored.image_hash != "fake-image"


def test_receipt_outside_trip_dates_gets_warning(client, calls):
    calls.result["receipt"] = receipt(paid_at="2026-09-01T10:00")
    trip_id, admin, _ = new_trip(client)
    expense = upload(client, trip_id, admin).json()["expenses"][0]
    assert expense["warnings"] == ["결제 날짜가 여행 기간 밖이에요."]


def test_long_merchant_name_is_cut(client, calls):
    calls.result["receipt"] = receipt(merchant_name="가" * 200)
    trip_id, admin, _ = new_trip(client)
    assert len(upload(client, trip_id, admin).json()["expenses"][0]["merchant_name"]) == 80


def test_recognizer_error_passes_through(client, calls):
    calls.result["receipt"] = AppError(503, "RECOGNIZER_FAILED", "지금은 읽을 수 없어요.")
    trip_id, admin, _ = new_trip(client)
    response = upload(client, trip_id, admin)
    assert response.status_code == 503
    assert response.json()["error_code"] == "RECOGNIZER_FAILED"


def test_not_receipt_fallback(client, calls):
    calls.result["receipt"] = receipt(doc_type="not_receipt")
    trip_id, admin, _ = new_trip(client)
    assert upload(client, trip_id, admin).json()["error_code"] == "NOT_RECEIPT"


def test_member_cannot_upload(client, calls):
    trip_id, _, member = new_trip(client)
    assert upload(client, trip_id, member).json()["error_code"] == "ADMIN_ONLY"
    assert calls == []


def test_demo_trip_rejects_upload(client, calls):
    body = client.post("/api/demo-trip").json()
    response = upload(client, body["trip_id"], {"x-trip-token": body["admin_token"]})
    assert response.status_code == 403
    assert response.json()["error_code"] == "DEMO_READ_ONLY_UPLOAD"
    assert calls == []


def test_finalized_trip_rejects_upload(client, calls):
    trip_id, admin, _ = new_trip(client)
    upload(client, trip_id, admin)
    client.post(f"/api/trips/{trip_id}/finalize", headers=admin)
    assert upload(client, trip_id, admin).json()["error_code"] == "TRIP_FINALIZED"
    assert len(calls) == 1


def test_too_large_upload_is_413(client, calls):
    trip_id, admin, _ = new_trip(client)
    response = upload(client, trip_id, admin, data=b"x" * (10 * 1024 * 1024 + 100 * 1024))
    assert response.status_code == 413
    assert response.json()["error_code"] == "IMAGE_TOO_LARGE"
    assert calls == []


def test_missing_file_field_is_422(client, calls):
    trip_id, admin, _ = new_trip(client)
    response = client.post(f"/api/trips/{trip_id}/receipts", data={"x": "1"}, headers=admin)
    assert response.status_code == 422
    assert calls == []


def test_upload_never_spools_to_disk(client, calls, monkeypatch):
    class NoDisk(SpooledTemporaryFile):
        def rollover(self):
            raise AssertionError("사진이 디스크로 넘어갔어요")

    monkeypatch.setattr("starlette.formparsers.SpooledTemporaryFile", NoDisk)
    trip_id, admin, _ = new_trip(client)
    response = upload(client, trip_id, admin, data=b"y" * (5 * 1024 * 1024))
    assert response.status_code == 201
    assert len(calls[0]["raw"]) == 5 * 1024 * 1024


def test_client_ip_uses_last_forwarded_value(client, calls):
    trip_id, admin, _ = new_trip(client)
    upload(client, trip_id, {**admin, "x-forwarded-for": "1.1.1.1, 2.2.2.2"})
    assert calls[0]["client_ip"] == "2.2.2.2"


def test_wrong_token_beats_size_error(client, calls):
    trip_id, _, _ = new_trip(client)
    big = b"x" * (10 * 1024 * 1024 + 100 * 1024)
    response = upload(client, trip_id, {"x-trip-token": "wrong"}, data=big)
    assert (response.status_code, response.json()["error_code"]) == (404, "TRIP_NOT_FOUND")
    response = upload(client, trip_id, {"x-trip-token": "wrong"})
    assert response.status_code == 404
    assert calls == []
