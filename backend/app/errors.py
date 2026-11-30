"""HTTP 오류 형식. 모든 오류 응답은 {"error_code", "message"}다."""


class AppError(Exception):
    """사용자에게 보여 줄 오류. message는 입력 내용이 섞이지 않은 한국어 문장이다."""

    def __init__(self, status_code: int, error_code: str, message: str) -> None:
        super().__init__(error_code)
        self.status_code = status_code
        self.error_code = error_code
        self.message = message
