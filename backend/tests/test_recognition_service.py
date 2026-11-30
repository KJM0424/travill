import io
import logging
from pathlib import Path

import pytest
import core.image_utils  # noqa: F401  HEIF 열기 등록
from PIL import Image

from app.errors import AppError
from app.recognition import audit, service
from app.recognition.ratelimit import RateLimiter
from core.recognizer import RecognitionError
from core.schema import Receipt

FIXTURES = Path(__file__).parent / "fixtures" / "receipts"
LOG_COLUMNS = {
    "id", "trip_id", "image_hmac", "recognizer", "model", "prompt_version",
    "outcome", "error_code", "latency_ms", "image_bytes",
}


def fixture(name: str, **changes) -> Receipt:
    receipt = Receipt.model_validate_json((FIXTURES / f"{name}.json").read_text(encoding="utf-8"))
    return receipt.model_copy(update=changes)


def image(fmt: str = "JPEG", size=(40, 60)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, "white").save(buf, format=fmt)
    return buf.getvalue()


class FakeRecognizer:
    def __init__(self, result):
        self.result = result
        self.images: list[bytes] = []

    def recognize(self, image: bytes, prompt_version: str) -> Receipt:
        self.images.append(image)
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


@pytest.fixture
def env(monkeypatch):
    """가짜 인식기, 새 요청 제한, 기록을 모으는 목록을 끼운다."""
    state = {"rows": [], "recognizer": FakeRecognizer(fixture("food"))}
    monkeypatch.setattr(service, "get_recognizer", lambda: state["recognizer"])
    limiter = RateLimiter(per_ip_per_minute=10, per_trip=30, daily=300)
    monkeypatch.setattr(service, "get_limiter", lambda: limiter)
    monkeypatch.setattr(audit, "write", lambda row, settings=None, client=None: state["rows"].append(row))
    return state


def call(raw: bytes, trip_id="trip-1", ip="1.2.3.4", request_id="req-1") -> Receipt:
    return service.recognize_upload(raw, trip_id=trip_id, request_id=request_id, client_ip=ip)


def error_of(raw: bytes, **kwargs) -> AppError:
    with pytest.raises(AppError) as exc:
        call(raw, **kwargs)
    return exc.value


def test_success_returns_receipt_and_logs_ok(env):
    receipt = call(image())
    assert receipt.total_amount == 96000
    row = env["rows"][0]
    assert set(row) == LOG_COLUMNS
    assert row["outcome"] == "ok" and row["error_code"] is None
    assert row["id"] == "req-1" and row["trip_id"] == "trip-1"
    assert row["prompt_version"] == "v2"


def test_recognizer_gets_normalized_jpeg(env):
    call(image("PNG"))
    sent = env["recognizer"].images[0]
    assert Image.open(io.BytesIO(sent)).format == "JPEG"


@pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP", "HEIF"])
def test_supported_formats(env, fmt):
    assert call(image(fmt)).doc_type == "receipt"


def test_too_large(env):
    err = error_of(b"\xff" * (10 * 1024 * 1024 + 1))
    assert (err.status_code, err.error_code) == (413, "IMAGE_TOO_LARGE")
    assert env["recognizer"].images == []
    assert env["rows"][0]["error_code"] == "IMAGE_TOO_LARGE"


@pytest.mark.parametrize("raw", [b"not an image", image("GIF"), image("BMP"), b""])
def test_unsupported_image(env, raw):
    err = error_of(raw)
    assert (err.status_code, err.error_code) == (415, "UNSUPPORTED_IMAGE")
    assert env["recognizer"].images == []
    assert env["rows"][0]["outcome"] == "unsupported"


def test_not_receipt(env):
    env["recognizer"].result = fixture("not_receipt")
    err = error_of(image())
    assert (err.status_code, err.error_code) == (422, "NOT_RECEIPT")
    assert env["rows"][0]["outcome"] == "not_receipt"


def test_foreign_currency(env):
    env["recognizer"].result = fixture("food", currency="JPY")
    err = error_of(image())
    assert (err.status_code, err.error_code) == (422, "FOREIGN_CURRENCY")


def test_krw_currency_is_case_insensitive(env):
    env["recognizer"].result = fixture("food", currency=" krw ")
    assert call(image()).total_amount == 96000


@pytest.mark.parametrize("amount", [None, -1])
def test_amount_not_found(env, amount):
    env["recognizer"].result = fixture("food", total_amount=amount)
    err = error_of(image())
    assert (err.status_code, err.error_code) == (422, "AMOUNT_NOT_FOUND")


@pytest.mark.parametrize(
    "error", [RecognitionError("AI 서버가 바빠요"), RuntimeError("secret-key-123")]
)
def test_recognizer_failure_is_503(env, error):
    env["recognizer"].result = error
    err = error_of(image())
    assert (err.status_code, err.error_code) == (503, "RECOGNIZER_FAILED")
    assert "secret-key-123" not in err.message
    assert env["rows"][0]["outcome"] == "failed"


def test_missing_key_is_503(env, monkeypatch):
    monkeypatch.setattr(service, "get_recognizer", service._build_recognizer_uncached)
    monkeypatch.setattr(service, "get_settings", lambda: service.Settings(_env_file=None, anthropic_api_key=""))
    err = error_of(image())
    assert (err.status_code, err.error_code) == (503, "RECOGNIZER_FAILED")


def test_rate_limited(env, monkeypatch):
    limiter = RateLimiter(per_ip_per_minute=2, per_trip=30, daily=300)
    monkeypatch.setattr(service, "get_limiter", lambda: limiter)
    call(image())
    call(image())
    err = error_of(image())
    assert (err.status_code, err.error_code) == (429, "RATE_LIMITED")
    assert len(env["recognizer"].images) == 2
    assert env["rows"][-1]["outcome"] == "rate_limited"


def test_size_check_runs_before_rate_limit(env, monkeypatch):
    limiter = RateLimiter(per_ip_per_minute=1, per_trip=30, daily=300)
    monkeypatch.setattr(service, "get_limiter", lambda: limiter)
    error_of(b"\xff" * (10 * 1024 * 1024 + 1))
    assert call(image()).total_amount == 96000


def test_merchant_name_is_cut_to_80(env):
    env["recognizer"].result = fixture("food", merchant_name="가" * 200)
    assert len(call(image()).merchant_name) == 80


def test_audit_failure_still_returns_result(env, monkeypatch):
    def broken(row, settings=None, client=None):
        raise RuntimeError("down")

    monkeypatch.setattr(audit, "write", broken)
    assert call(image()).total_amount == 96000


def test_no_image_bytes_in_logs_or_records(env, caplog):
    raw = image("PNG", size=(30, 30))
    marker = raw[:64]
    with caplog.at_level(logging.DEBUG):
        call(raw)
        env["recognizer"].result = RecognitionError("실패")
        error_of(raw)
        error_of(b"GIF89a-not-really-" + b"\x00" * 64)
    for row in env["rows"]:
        assert set(row) == LOG_COLUMNS
        for value in row.values():
            assert not isinstance(value, (bytes, bytearray))
            assert not (isinstance(value, str) and len(value) > 64)
        assert row["image_hmac"] is None or len(row["image_hmac"]) == 64
    assert env["rows"][0]["image_bytes"] == len(raw)
    text = caplog.text
    assert repr(marker) not in text and marker.hex() not in text
    assert "GIF89a" not in text
    # Pillow의 DEBUG 로그는 PNG 조각 이름(b'IHDR')만 bytes로 남긴다. 우리 로그만 엄격히 본다.
    for record in (r for r in caplog.records if r.name.startswith("app.")):
        for arg in record.args or ():
            assert not isinstance(arg, (bytes, bytearray))


def test_image_hmac_uses_normalized_bytes(env, monkeypatch):
    monkeypatch.setattr(service, "_hmac_key", lambda settings: "fixed")
    call(image())
    sent = env["recognizer"].images[0]
    assert env["rows"][0]["image_hmac"] == audit.image_hmac("fixed", sent)
