"""테스트셋으로 인식 정확도를 잰다.

사용법: python -m eval.run_eval --prompt v1 [--recognizer claude|gemini|mock]
       [--source synthetic|real|photo] [--interval 초] [--limit N]

claude는 ANTHROPIC_API_KEY, RECOGNIZER_MODEL, RECOGNIZER_TIMEOUT_S를 환경 변수에서 읽는다.
"""

import argparse
import json
import os
import time
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

from core.recognize_service import MAX_FILES, recognize_batch
from core.recognizer import MockRecognizer, RecognitionError, Recognizer
from eval.metrics import FIELDS, score_case, summarize

EVAL_DIR = Path(__file__).resolve().parent
GROUND_TRUTH_PATH = EVAL_DIR / "ground_truth.json"
IMAGES_DIR = EVAL_DIR / "images"
RESULTS_DIR = EVAL_DIR / "results"


def evaluate(
    entries: list[dict],
    recognizer: Recognizer,
    prompt_version: str,
    images_dir: Path,
    interval: float = 0,
    sleep: Callable[[float], None] = time.sleep,
) -> list[dict]:
    """라벨 항목마다 인식하고 채점한 행을 입력 순서대로 돌려준다. 캐시는 쓰지 않는다.

    interval이 0보다 크면 한 장씩, 그 초만큼 쉬며 부른다(무료 등급의 분당 호출 한도 대비).
    """
    outcomes = {}
    present = [e for e in entries if (images_dir / e["file"]).exists()]
    size = 1 if interval > 0 else MAX_FILES
    for start in range(0, len(present), size):
        if start and interval > 0:
            sleep(interval)
        chunk = present[start : start + size]
        files = [(e["file"], (images_dir / e["file"]).read_bytes()) for e in chunk]
        for outcome in recognize_batch(files, recognizer, prompt_version, cache={}):
            outcomes[outcome.filename] = outcome
    return [_score_row(entry, outcomes.get(entry["file"])) for entry in entries]


def select_entries(entries: list[dict], source: str | None, limit: int | None) -> list[dict]:
    """출처(real·synthetic)로 거른 뒤 앞에서부터 limit건."""
    chosen = [e for e in entries if source is None or e["source"] == source]
    return chosen[:limit]


def _score_row(entry: dict, outcome) -> dict:
    receipt = outcome.receipt if outcome else None
    error = outcome.error if outcome else f"이미지 파일이 없습니다: {entry['file']}"
    return {
        "file": entry["file"],
        "source": entry["source"],
        "kind": entry["kind"],
        **score_case(entry["expected"], receipt),
        "seconds": outcome.elapsed_s if outcome else 0.0,
        "error": error,
        "expected": entry["expected"],
        "actual": receipt.model_dump() if receipt else None,
    }


def save_results(
    rows: list[dict], prompt_version: str, results_dir: Path, stamp: str, title: str = ""
) -> tuple[Path, Path]:
    """행 전체는 JSON(커밋하지 않음), 요약과 틀린 건은 Markdown으로 남긴다."""
    results_dir.mkdir(parents=True, exist_ok=True)
    raw_path = results_dir / f"{prompt_version}_{stamp}.json"
    md_path = results_dir / f"{prompt_version}_{stamp}_summary.md"
    raw_path.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    md_path.write_text(summary_markdown(rows, title or f"{prompt_version} {stamp}"), encoding="utf-8")
    return raw_path, md_path


def summary_markdown(rows: list[dict], title: str) -> str:
    """요약 표와 틀린 건 목록을 Markdown으로 만든다."""
    table = summarize(rows)
    columns = list(table.columns)
    lines = [f"# {title}", "", "| source | " + " | ".join(columns) + " |"]
    lines.append("|---" * (len(columns) + 1) + "|")
    for source, stats in table.iterrows():
        cells = [f"{int(v)}" if c == "count" else f"{v:.3f}" for c, v in stats.items()]
        lines.append(f"| {source} | " + " | ".join(cells) + " |")
    lines += ["", "## 틀린 건 (파일 | 필드 | 기대값 | 실제값)", ""]
    lines += [f"- {line}" for line in mismatch_lines(rows)] or ["없음"]
    return "\n".join(lines) + "\n"


def mismatch_lines(rows: list[dict]) -> list[str]:
    """틀린 건을 '파일 | 필드 | 기대값 | 실제값'으로 나열한다. 실패 분석의 재료다."""
    lines = []
    for row in rows:
        if row["error"]:
            lines.append(f"{row['file']} | 오류 | - | {row['error']}")
            continue
        for field in FIELDS:
            if not row[field]:
                actual = row["actual"].get(field) if row["actual"] else None
                lines.append(f"{row['file']} | {field} | {row['expected'][field]} | {actual}")
    return lines


def make_recognizer(kind: str) -> Recognizer:
    """인식기 이름으로 인식기를 만든다. 키가 없으면 RecognitionError."""
    if kind == "mock":
        return MockRecognizer()
    if kind == "gemini":
        from core.recognizer.gemini import DEFAULT_MODEL, GeminiRecognizer

        return GeminiRecognizer(
            os.environ.get("GEMINI_API_KEY", ""),
            model=os.environ.get("GEMINI_MODEL", DEFAULT_MODEL),
        )
    from core.recognizer.claude import DEFAULT_MODEL, DEFAULT_TIMEOUT_S, ClaudeRecognizer

    return ClaudeRecognizer(
        os.environ.get("ANTHROPIC_API_KEY", ""),
        model=os.environ.get("RECOGNIZER_MODEL", DEFAULT_MODEL),
        timeout_s=float(os.environ.get("RECOGNIZER_TIMEOUT_S", DEFAULT_TIMEOUT_S)),
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="영수증 인식 정확도 평가")
    parser.add_argument("--prompt", required=True, help="프롬프트 버전 (예: v1)")
    parser.add_argument("--recognizer", choices=["claude", "gemini", "mock"], default="claude")
    parser.add_argument("--limit", type=int, help="앞에서부터 N건만 평가")
    parser.add_argument("--source", choices=["real", "synthetic", "photo"], help="이 출처만 평가")
    parser.add_argument(
        "--interval", type=float, default=0, help="한 장씩 이 초만큼 쉬며 부른다(호출 한도 대비)"
    )
    args = parser.parse_args()

    try:
        recognizer = make_recognizer(args.recognizer)
    except RecognitionError as e:
        raise SystemExit(str(e)) from None
    entries = json.loads(GROUND_TRUTH_PATH.read_text(encoding="utf-8"))
    entries = select_entries(entries, args.source, args.limit)
    rows = evaluate(entries, recognizer, args.prompt, IMAGES_DIR, interval=args.interval)
    # 같은 프롬프트로 인식기만 바꿔 비교하므로 결과 파일 이름에 인식기를 남긴다.
    stamp = f"{datetime.now().strftime('%Y%m%d-%H%M')}_{args.recognizer}"
    model = os.environ.get("RECOGNIZER_MODEL", "") if args.recognizer == "claude" else ""
    title = f"{args.prompt} · {args.recognizer} {model} · {args.source or 'all'} · {stamp}"
    raw_path, md_path = save_results(rows, args.prompt, RESULTS_DIR, stamp, title=title)

    print(summarize(rows).round(3).to_string())
    print("\n틀린 건 (파일 | 필드 | 기대값 | 실제값)")
    print("\n".join(mismatch_lines(rows)) or "없음")
    print(f"\n저장: {raw_path}\n저장: {md_path}")


if __name__ == "__main__":
    main()
