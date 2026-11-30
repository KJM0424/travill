"""영수증 인식 진입점. 트랙 B가 채운다. 이 파일은 합치기 전까지 쓰는 최소 구현이다."""

from app.errors import AppError
from core.schema import Receipt


def recognize_upload(raw: bytes, *, trip_id: str, request_id: str, client_ip: str) -> Receipt:
    """사진 한 장을 읽어 core.schema.Receipt를 돌려준다. 실패는 AppError로 낸다."""
    raise AppError(503, "RECOGNIZER_FAILED", "지금은 영수증을 읽을 수 없어요. 직접 추가해 주세요.")
