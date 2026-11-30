"""실제 Claude API를 부른다. `pytest -m live`로만 돈다."""

import json
import os
from pathlib import Path

import pytest

from core.image_utils import normalize_image
from core.recognizer.claude import ClaudeRecognizer

EVAL_DIR = Path(__file__).resolve().parents[1] / "eval"


@pytest.mark.live
def test_claude_reads_synthetic_receipt():
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        pytest.skip("ANTHROPIC_API_KEY가 없어요")
    entries = json.loads((EVAL_DIR / "ground_truth.json").read_text(encoding="utf-8"))
    entry = next(e for e in entries if e["file"] == "synthetic/s01.png")
    image = normalize_image((EVAL_DIR / "images" / entry["file"]).read_bytes())
    receipt = ClaudeRecognizer(key).recognize(image, "v2")
    assert receipt.doc_type != "not_receipt"
    assert receipt.total_amount == entry["expected"]["total_amount"]
