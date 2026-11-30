import json

import pytest

from core.recognizer import MockRecognizer, RecognitionError
from core.recognizer.claude import ClaudeRecognizer
from eval.run_eval import (
    GROUND_TRUTH_PATH,
    IMAGES_DIR,
    evaluate,
    make_recognizer,
    save_results,
    select_entries,
    summary_markdown,
)


def test_make_claude_recognizer_reads_env(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "dummy")
    monkeypatch.setenv("RECOGNIZER_MODEL", "claude-test")
    recognizer = make_recognizer("claude")
    assert isinstance(recognizer, ClaudeRecognizer) and recognizer._model == "claude-test"


def test_make_claude_without_key_fails(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    with pytest.raises(RecognitionError):
        make_recognizer("claude")


def test_mock_run_on_synthetic_writes_markdown(tmp_path):
    entries = select_entries(json.loads(GROUND_TRUTH_PATH.read_text(encoding="utf-8")), "synthetic", None)
    assert len(entries) == 13
    rows = evaluate(entries, MockRecognizer(), "v2", IMAGES_DIR)
    assert len(rows) == 13 and all(r["error"] is None for r in rows)
    raw_path, md_path = save_results(rows, "v2", tmp_path, "stamp", title="mock")
    text = md_path.read_text(encoding="utf-8")
    assert text.startswith("# mock") and "| synthetic |" in text and "core3" in text
    assert raw_path.suffix == ".json"


def test_summary_markdown_lists_errors():
    rows = [{
        "file": "a.png", "source": "synthetic", "kind": "food", "doc_type": False,
        "merchant_name": False, "paid_at": False, "total_amount": False, "core3": False,
        "seconds": 1.0, "error": "실패", "expected": {}, "actual": None,
    }]
    assert "a.png | 오류 | - | 실패" in summary_markdown(rows, "t")
