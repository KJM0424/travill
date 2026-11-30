import base64
from pathlib import Path
from types import SimpleNamespace

import anthropic
import httpx
import pytest

from core.recognizer import RecognitionError
from core.recognizer.claude import DEFAULT_MODEL, MESSAGES, ClaudeRecognizer
from core.schema import Receipt

FIXTURES = Path(__file__).parent / "fixtures" / "receipts"
FOOD = Receipt.model_validate_json((FIXTURES / "food.json").read_text(encoding="utf-8"))
REQUEST = httpx.Request("POST", "https://api.anthropic.com/v1/messages")


class FakeMessages:
    def __init__(self, result):
        self._result = result
        self.calls: list[dict] = []

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        if isinstance(self._result, Exception):
            raise self._result
        return self._result


def fake_client(result):
    return SimpleNamespace(messages=FakeMessages(result))


def ok(parsed=FOOD, stop_reason="end_turn"):
    return SimpleNamespace(parsed_output=parsed, stop_reason=stop_reason)


def status_error(cls, code: int, body: str = "secret-key-123 raw body"):
    response = httpx.Response(code, request=REQUEST, text=body)
    return cls(body, response=response, body=None)


def recognize(result, prompt_version="v2"):
    client = fake_client(result)
    receipt = ClaudeRecognizer("k", client=client).recognize(b"jpeg-bytes", prompt_version)
    return receipt, client.messages.calls


def recognize_error(result) -> str:
    with pytest.raises(RecognitionError) as exc:
        recognize(result)
    return str(exc.value)


def test_returns_parsed_receipt():
    receipt, _ = recognize(ok())
    assert receipt.total_amount == 96000


def test_sends_image_prompt_schema_without_thinking():
    _, calls = recognize(ok())
    call = calls[0]
    assert call["model"] == DEFAULT_MODEL == "claude-haiku-5-5"
    assert call["output_format"] is Receipt
    assert call["thinking"] == {"type": "disabled"}
    image, text = call["messages"][0]["content"]
    assert image["type"] == "image"
    assert image["source"]["media_type"] == "image/jpeg"
    assert base64.b64decode(image["source"]["data"]) == b"jpeg-bytes"
    assert "v2에서 더함" in text["text"]


def test_uses_prompt_version():
    _, calls = recognize(ok(), prompt_version="v1")
    assert "v2에서 더함" not in calls[0]["messages"][0]["content"][1]["text"]


def test_default_client_has_timeout_and_no_retries():
    r = ClaudeRecognizer("dummy-key", timeout_s=20)
    assert r._client.timeout == 20
    assert r._client.max_retries == 0


def test_missing_api_key():
    with pytest.raises(RecognitionError, match="키"):
        ClaudeRecognizer("")


def test_unknown_prompt_version():
    with pytest.raises(RecognitionError, match="v999"):
        recognize(ok(), prompt_version="v999")


def test_timeout_is_korean():
    assert recognize_error(anthropic.APITimeoutError(request=REQUEST)) == MESSAGES["timeout"]


def test_connection_error_is_korean():
    assert recognize_error(anthropic.APIConnectionError(request=REQUEST)) == MESSAGES["network"]


@pytest.mark.parametrize(
    "cls,code",
    [(anthropic.AuthenticationError, 401), (anthropic.PermissionDeniedError, 403)],
)
def test_bad_key_hides_raw_response(cls, code):
    message = recognize_error(status_error(cls, code))
    assert message == MESSAGES["bad_key"] and "secret-key-123" not in message


def test_rate_limit():
    assert recognize_error(status_error(anthropic.RateLimitError, 429)) == MESSAGES["rate_limit"]


def test_server_error_shows_code_only():
    message = recognize_error(status_error(anthropic.InternalServerError, 500))
    assert message == MESSAGES["server"].format(code=500) and "raw body" not in message


def test_refusal_is_failure():
    assert recognize_error(ok(parsed=None, stop_reason="refusal")) == MESSAGES["refusal"]


@pytest.mark.parametrize("stop_reason", ["end_turn", "max_tokens"])
def test_missing_parsed_output_is_format_error(stop_reason):
    assert recognize_error(ok(parsed=None, stop_reason=stop_reason)) == MESSAGES["format"]


def test_unexpected_exception_is_format_error_without_detail():
    message = recognize_error(ValueError("secret-key-123 bad json"))
    assert message == MESSAGES["format"] and "secret-key-123" not in message
