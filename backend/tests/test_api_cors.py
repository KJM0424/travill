"""브라우저의 사전 요청(preflight)이 화면이 쓰는 헤더를 모두 허용받는지 본다."""

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings

ORIGIN = "https://travill.example"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("REPO", "memory")
    monkeypatch.setenv("RECOGNIZER", "mock")
    monkeypatch.setenv("WEB_ORIGINS", ORIGIN)
    get_settings.cache_clear()
    from app.main import create_app

    with TestClient(create_app()) as test_client:
        yield test_client
    get_settings.cache_clear()


@pytest.mark.parametrize(
    ("method", "path", "headers"),
    [
        ("GET", "/api/me", "authorization"),
        ("POST", "/api/me/friends", "authorization,content-type"),
        ("POST", "/api/trips", "authorization,content-type"),
        ("GET", "/api/trips/x", "authorization,x-trip-token"),
        ("PUT", "/api/me/payout", "authorization,content-type"),
        ("POST", "/api/trips/x/receipts", "x-trip-token"),
    ],
)
def test_preflight_allows_headers_the_web_sends(client, method, path, headers):
    response = client.options(
        path,
        headers={
            "origin": ORIGIN,
            "access-control-request-method": method,
            "access-control-request-headers": headers,
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ORIGIN
    allowed = response.headers["access-control-allow-headers"].lower()
    for name in headers.split(","):
        assert name in allowed


def test_preflight_from_other_origin_is_refused(client):
    response = client.options(
        "/api/me",
        headers={
            "origin": "https://other.example",
            "access-control-request-method": "GET",
            "access-control-request-headers": "authorization",
        },
    )
    assert "access-control-allow-origin" not in response.headers
