"""HTTP 오류. 트랙 B의 최소 파일이다. 합칠 때 트랙 A의 것을 쓴다."""


class AppError(Exception):
    """사용자에게 보여 줄 오류. message는 입력 내용을 넣지 않은 한국어 문장이다."""

    def __init__(self, status_code: int, error_code: str, message: str):
        super().__init__(error_code)
        self.status_code = status_code
        self.error_code = error_code
        self.message = message
