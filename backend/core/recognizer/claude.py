"""Claude로 영수증 이미지를 인식한다."""

import base64

import anthropic

from core.recognizer.base import RecognitionError, load_prompt
from core.schema import Receipt

DEFAULT_MODEL = "claude-haiku-5-5"
DEFAULT_TIMEOUT_S = 20.0
MAX_TOKENS = 4096
# 사용자에게 보이는 안내. SDK의 영어 원문은 보여 주지 않는다. 키가 섞여 나올 수도 있다.
MESSAGES = {
    "bad_key": "AI 키가 맞지 않거나 쓸 권한이 없어요. 앱 설정의 ANTHROPIC_API_KEY를 확인해 주세요.",
    "rate_limit": "AI 요청이 한꺼번에 몰렸어요. 1분쯤 뒤에 다시 올려 주세요.",
    "timeout": "AI가 제시간에 답하지 않았어요. 잠시 뒤에 다시 올려 주세요.",
    "network": "AI 서버에 연결하지 못했어요. 잠시 뒤에 다시 올려 주세요.",
    "server": "AI 서버에서 오류가 났어요(HTTP {code}). 잠시 뒤에 다시 올려 주세요.",
    "refusal": "AI가 이 사진을 읽지 않았어요. 직접 입력해 주세요.",
    "format": "AI 응답 형식이 올바르지 않아요.",
}


class ClaudeRecognizer:
    def __init__(
        self,
        api_key: str,
        model: str = DEFAULT_MODEL,
        timeout_s: float = DEFAULT_TIMEOUT_S,
        client=None,
    ):
        if not api_key:
            raise RecognitionError("Claude API 키가 설정되지 않았어요.")
        self._model = model
        # 재시도하지 않는다. 사용자는 실패를 보고 다시 올리거나 직접 입력한다.
        self._client = client or anthropic.Anthropic(
            api_key=api_key, timeout=timeout_s, max_retries=0
        )

    def recognize(self, image: bytes, prompt_version: str) -> Receipt:
        """정리된 JPEG 한 장을 읽어 Receipt로 돌려준다. 실패는 RecognitionError로 낸다."""
        try:
            prompt = load_prompt(prompt_version)
        except ValueError as e:
            raise RecognitionError(str(e)) from None
        content = [
            {
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": "image/jpeg",
                    "data": base64.standard_b64encode(image).decode("ascii"),
                },
            },
            {"type": "text", "text": prompt},
        ]
        try:
            response = self._client.messages.parse(
                model=self._model,
                max_tokens=MAX_TOKENS,
                thinking={"type": "disabled"},
                messages=[{"role": "user", "content": content}],
                output_format=Receipt,
            )
        except anthropic.APITimeoutError:
            raise RecognitionError(MESSAGES["timeout"]) from None
        except anthropic.APIConnectionError:
            raise RecognitionError(MESSAGES["network"]) from None
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError):
            raise RecognitionError(MESSAGES["bad_key"]) from None
        except anthropic.RateLimitError:
            raise RecognitionError(MESSAGES["rate_limit"]) from None
        except anthropic.APIStatusError as e:
            raise RecognitionError(MESSAGES["server"].format(code=e.status_code)) from None
        except Exception:  # noqa: BLE001
            # 응답 JSON이 스키마와 맞지 않는 경우 등. 원문은 보여 주지 않는다.
            raise RecognitionError(MESSAGES["format"]) from None
        if response.stop_reason == "refusal":
            raise RecognitionError(MESSAGES["refusal"])
        if response.parsed_output is None:
            raise RecognitionError(MESSAGES["format"])
        return response.parsed_output
