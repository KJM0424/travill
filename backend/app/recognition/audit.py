"""인식 기록. 사진 대신 HMAC 지문과 크기, 결과만 Supabase recognition_logs에 남긴다."""

import hashlib
import hmac
import logging

import httpx

from app.config import Settings

logger = logging.getLogger(__name__)

TIMEOUT_S = 2.0
TABLE = "recognition_logs"


def image_hmac(key: str, image: bytes) -> str:
    """HMAC-SHA256(key, image)의 16진수 문자열."""
    return hmac.new(key.encode("utf-8"), image, hashlib.sha256).hexdigest()


def write(row: dict, settings: Settings, client: httpx.Client | None = None) -> bool:
    """한 행을 쓴다. 실패해도 예외를 내지 않고 False를 돌려준다."""
    if not settings.supabase_url or not settings.supabase_service_role_key:
        return False
    key = settings.supabase_service_role_key
    url = f"{settings.supabase_url.rstrip('/')}/rest/v1/{TABLE}"
    headers = {"apikey": key, "Authorization": f"Bearer {key}", "Prefer": "return=minimal"}
    try:
        if client is None:
            response = httpx.post(url, json=row, headers=headers, timeout=TIMEOUT_S)
        else:
            response = client.post(url, json=row, headers=headers, timeout=TIMEOUT_S)
        response.raise_for_status()
    except Exception as exc:  # noqa: BLE001
        # 예외 문자열에는 주소나 응답이 실릴 수 있어 종류만 남긴다.
        logger.warning("recognition log write failed: %s", type(exc).__name__)
        return False
    return True
