import json
import logging

import httpx

from app.config import Settings
from app.recognition import audit

SETTINGS = Settings(
    _env_file=None,
    supabase_url="https://example.supabase.co",
    supabase_service_role_key="service-key",
    log_hmac_key="hmac-key",
)
ROW = {"id": "req-1", "trip_id": "trip-1", "outcome": "ok", "image_hmac": "ab" * 32}


def client(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_image_hmac_is_keyed_and_stable():
    a = audit.image_hmac("k1", b"img")
    assert a == audit.image_hmac("k1", b"img") != audit.image_hmac("k2", b"img")
    assert len(a) == 64


def test_writes_row_to_recognition_logs():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["headers"] = request.headers
        seen["body"] = json.loads(request.content)
        return httpx.Response(201)

    assert audit.write(ROW, SETTINGS, client=client(handler)) is True
    assert seen["url"] == "https://example.supabase.co/rest/v1/recognition_logs"
    assert seen["headers"]["apikey"] == "service-key"
    assert seen["headers"]["authorization"] == "Bearer service-key"
    assert seen["body"] == ROW


def test_default_timeout_is_two_seconds():
    assert audit.TIMEOUT_S == 2.0


def test_failure_does_not_raise_and_logs_kind_only(caplog):
    def handler(request):
        raise httpx.ConnectTimeout("secret detail service-key", request=request)

    with caplog.at_level(logging.WARNING):
        assert audit.write(ROW, SETTINGS, client=client(handler)) is False
    assert "ConnectTimeout" in caplog.text
    assert "service-key" not in caplog.text and "secret detail" not in caplog.text


def test_http_error_status_does_not_raise():
    assert audit.write(ROW, SETTINGS, client=client(lambda r: httpx.Response(500))) is False


def test_skips_without_supabase():
    calls = []
    settings = Settings(_env_file=None, supabase_url="", supabase_service_role_key="")
    assert audit.write(ROW, settings, client=client(lambda r: calls.append(r))) is False
    assert calls == []
