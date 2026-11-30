"""서버가 뜰 때 첫 인식에서 하던 준비를 미리 한다. 실제 Claude 호출은 하지 않는다(비용)."""

import io
import logging
import time
from collections.abc import Callable

from PIL import Image
from pydantic import TypeAdapter

from app.config import Settings
from app.repo.base import TripRepo
from core.image_utils import normalize_image
from core.recognizer import load_prompt
from core.schema import Receipt

logger = logging.getLogger("travill")


def _tiny_png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(buf, format="PNG")
    return buf.getvalue()


def _recognizer() -> None:
    # anthropic SDK import와 클라이언트 생성. 첫 인식이 느렸던 가장 큰 원인이다.
    from app.recognition.service import get_recognizer

    get_recognizer()


def warm_up(settings: Settings, repo: TripRepo) -> dict[str, int]:
    """단계별로 준비하고 걸린 ms를 돌려준다. 한 단계가 실패해도 나머지는 한다."""
    steps: list[tuple[str, Callable[[], object]]] = [
        ("recognizer", _recognizer),
        # SDK가 첫 호출에서 만드는 Receipt JSON 스키마.
        ("receipt_schema", lambda: TypeAdapter(Receipt).json_schema()),
        ("prompt", lambda: load_prompt(settings.prompt_version)),
        # Pillow 플러그인 등록과 PNG 읽기·JPEG 쓰기 경로.
        ("image", lambda: normalize_image(_tiny_png())),
        # Supabase 연결(DNS, TLS)을 미리 연다.
        ("repo", getattr(repo, "warm", lambda: None)),
    ]
    took: dict[str, int] = {}
    for name, step in steps:
        started = time.perf_counter()
        try:
            step()
        except Exception as exc:  # noqa: BLE001
            logger.warning("warm-up %s failed: %s", name, type(exc).__name__)
        took[name] = int((time.perf_counter() - started) * 1000)
    logger.info("warm-up ms %s", took)
    return took
