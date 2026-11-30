"""영수증 사진 한 장을 읽는다: 크기 검사 → 요청 제한 → 정리 → 인식 → 결과 검사 → 기록."""

import io
import logging
import os
import secrets
import time
from functools import lru_cache

from fastapi import BackgroundTasks
from PIL import Image

from app.config import Settings, get_settings
from app.errors import AppError
from app.recognition import audit
from app.recognition.ratelimit import RateLimiter
from core.image_utils import normalize_image
from core.recognizer import MockRecognizer, RecognitionError, Recognizer
from core.schema import Receipt

logger = logging.getLogger(__name__)

MAX_IMAGE_BYTES = 10 * 1024 * 1024
# Pillow가 붙이는 형식 이름. HEIC는 pillow-heif가 HEIF로 연다.
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP", "HEIF"}
MAX_MERCHANT_CHARS = 80
MAX_WARNINGS = 5
MAX_WARNING_CHARS = 200

ERRORS = {
    "IMAGE_TOO_LARGE": (413, "사진은 10MB까지 올릴 수 있어요."),
    "RATE_LIMITED": (429, "사진을 너무 많이 올렸어요. 잠시 뒤에 다시 올리거나 직접 입력해 주세요."),
    "UNSUPPORTED_IMAGE": (415, "JPEG, PNG, WebP, HEIC 사진만 읽을 수 있어요."),
    "NOT_RECEIPT": (422, "영수증 사진이 아닌 것 같아요. 다른 사진을 올리거나 직접 입력해 주세요."),
    "FOREIGN_CURRENCY": (422, "원화가 아닌 영수증은 아직 읽을 수 없어요. 원화로 직접 입력해 주세요."),
    "AMOUNT_NOT_FOUND": (422, "결제 금액을 읽지 못했어요. 직접 입력해 주세요."),
    "RECOGNIZER_FAILED": (503, "지금은 영수증을 읽을 수 없어요. 잠시 뒤에 다시 올리거나 직접 입력해 주세요."),
}
# 오류 코드 → recognition_logs.outcome
OUTCOMES = {
    "IMAGE_TOO_LARGE": "unsupported",
    "UNSUPPORTED_IMAGE": "unsupported",
    "RATE_LIMITED": "rate_limited",
    "NOT_RECEIPT": "not_receipt",
}

_FALLBACK_HMAC_KEY = secrets.token_hex(32)


class _Rejected(Exception):
    def __init__(self, error_code: str):
        super().__init__(error_code)
        self.error_code = error_code


def recognize_upload(
    raw: bytes,
    *,
    trip_id: str,
    request_id: str,
    client_ip: str,
    background: BackgroundTasks | None = None,
) -> Receipt:
    """사진 한 장을 읽어 core.schema.Receipt를 돌려준다. 실패는 AppError로 낸다.

    background를 주면 인식 기록 쓰기를 응답 뒤 작업으로 미룬다. 그 작업에는 지문과 숫자만 넘긴다.
    """
    settings = get_settings()
    started = time.perf_counter()
    state: dict = {"image_hmac": None}
    error_code = None
    try:
        return _recognize(raw, trip_id, client_ip, settings, state)
    except _Rejected as rejected:
        error_code = rejected.error_code
        status_code, message = ERRORS[error_code]
        raise AppError(status_code, error_code, message) from None
    finally:
        _record(
            settings, request_id, trip_id, len(raw), state["image_hmac"], error_code, started, background
        )


def _recognize(
    raw: bytes, trip_id: str, client_ip: str, settings: Settings, state: dict
) -> Receipt:
    if len(raw) > MAX_IMAGE_BYTES:
        raise _Rejected("IMAGE_TOO_LARGE")
    if not get_limiter().allow(client_ip, trip_id):
        raise _Rejected("RATE_LIMITED")
    image = _normalize(raw)
    state["image_hmac"] = audit.image_hmac(_hmac_key(settings), image)
    try:
        receipt = get_recognizer().recognize(image, settings.prompt_version)
    except RecognitionError:
        raise _Rejected("RECOGNIZER_FAILED") from None
    except Exception as exc:  # noqa: BLE001
        logger.warning("recognizer raised %s", type(exc).__name__)
        raise _Rejected("RECOGNIZER_FAILED") from None
    return _check(receipt)


def _normalize(raw: bytes) -> bytes:
    """허용 형식인지 본 뒤 EXIF를 지우고 줄인 JPEG로 바꾼다."""
    try:
        with Image.open(io.BytesIO(raw)) as img:
            fmt = img.format
        if fmt not in ALLOWED_FORMATS:
            raise _Rejected("UNSUPPORTED_IMAGE")
        return normalize_image(raw)
    except _Rejected:
        raise
    except Exception:  # noqa: BLE001
        raise _Rejected("UNSUPPORTED_IMAGE") from None


def _check(receipt: Receipt) -> Receipt:
    """결제를 만들 수 없는 결과를 거르고, 화면에 보일 글자 길이를 줄인다."""
    if receipt.doc_type == "not_receipt":
        raise _Rejected("NOT_RECEIPT")
    if receipt.currency.strip().upper() != "KRW":
        raise _Rejected("FOREIGN_CURRENCY")
    if receipt.total_amount is None or receipt.total_amount < 0:
        raise _Rejected("AMOUNT_NOT_FOUND")
    merchant = receipt.merchant_name
    warnings = [w[:MAX_WARNING_CHARS] for w in receipt.warnings[:MAX_WARNINGS]]
    return receipt.model_copy(
        update={
            "merchant_name": merchant[:MAX_MERCHANT_CHARS] if merchant else merchant,
            "currency": "KRW",
            "warnings": warnings,
        }
    )


def _record(
    settings: Settings,
    request_id: str,
    trip_id: str,
    image_bytes: int,
    image_hmac: str | None,
    error_code: str | None,
    started: float,
    background: BackgroundTasks | None = None,
) -> None:
    """인식 기록을 남긴다. 기록이 실패해도 결과에는 영향이 없다."""
    outcome = "ok" if error_code is None else OUTCOMES.get(error_code, "failed")
    row = {
        "id": request_id,
        "trip_id": trip_id,
        "image_hmac": image_hmac,
        "recognizer": settings.recognizer,
        "model": settings.recognizer_model if settings.recognizer == "claude" else None,
        "prompt_version": settings.prompt_version,
        "outcome": outcome,
        "error_code": error_code,
        "latency_ms": int((time.perf_counter() - started) * 1000),
        "image_bytes": image_bytes,
    }
    logger.info(
        "recognition request_id=%s outcome=%s error_code=%s latency_ms=%d",
        request_id, outcome, error_code, row["latency_ms"],
    )
    if background is not None:
        background.add_task(_write_log, row, settings)
    else:
        _write_log(row, settings)


def _write_log(row: dict, settings: Settings) -> None:
    try:
        audit.write(row, settings)
    except Exception as exc:  # noqa: BLE001
        logger.warning("recognition log raised %s", type(exc).__name__)


def _hmac_key(settings: Settings) -> str:
    """LOG_HMAC_KEY. 비어 있으면(메모리 모드) 프로세스마다 새로 만든 키를 쓴다."""
    return settings.log_hmac_key or _FALLBACK_HMAC_KEY


@lru_cache
def get_limiter() -> RateLimiter:
    """서버 전체가 함께 쓰는 요청 제한."""
    return RateLimiter(daily=get_settings().recognize_daily_limit)


def _build_recognizer_uncached() -> Recognizer:
    settings = get_settings()
    if settings.recognizer == "mock":
        return MockRecognizer()
    if settings.recognizer == "gemini":
        from core.recognizer.gemini import GeminiRecognizer

        return GeminiRecognizer(os.environ.get("GEMINI_API_KEY", ""))
    from core.recognizer.claude import ClaudeRecognizer

    return ClaudeRecognizer(
        settings.anthropic_api_key,
        model=settings.recognizer_model,
        timeout_s=settings.recognizer_timeout_s,
    )


@lru_cache
def _cached_recognizer() -> Recognizer:
    return _build_recognizer_uncached()


def get_recognizer() -> Recognizer:
    """설정의 RECOGNIZER로 인식기를 만든다. 키가 없으면 RecognitionError(503으로 바뀐다)."""
    return _cached_recognizer()
