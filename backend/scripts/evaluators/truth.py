"""面试题标准答案评测：要点覆盖 + 难度分类 + 格式。

判据是确定性的：每题人工写「必须提到」的要点（同义写法给多组），答案里命中即算。
不做事实性 judge —— 那是下一轮的事；先把「漏没漏关键点」量出来。
"""
from __future__ import annotations

import re
from pathlib import Path

from app.services.ai_service import generate_answer_notes_batch

from .common import EVALS_DIR, SuiteResult, load_json, pct

DATA_PATH = EVALS_DIR / "truth" / "truth_golden.json"

_BATCH = 4
_MIN_CHARS, _MAX_CHARS = 300, 800


def _norm(text: str) -> str:
    return re.sub(r"\s+", "", (text or "").lower())


def check_answer(case: dict, item: dict) -> list[str]:
    """纯规则检查，返回失败原因（空 = 通过）。"""
    problems: list[str] = []
    summary = item.get("summary") or ""
    key_points = item.get("key_points") or []
    if not summary:
        return ["答案为空"]
    if not (_MIN_CHARS <= len(summary) <= _MAX_CHARS):
        problems.append(f"篇幅 {len(summary)} 字（期望 {_MIN_CHARS}-{_MAX_CHARS}）")
    if not (3 <= len(key_points) <= 5):
        problems.append(f"要点数 {len(key_points)}（期望 3-5）")

    answer = _norm(summary + "".join(key_points))
    for group in case.get("must_cover") or []:
        alternatives = group if isinstance(group, list) else [group]
        if not any(_norm(word) in answer for word in alternatives if word):
            problems.append(f"漏要点：{'/'.join(alternatives)}")

    expected = case.get("difficulty")
    got = (item.get("difficulty") or "").lower()
    if expected and got != expected:
        problems.append(f"难度 {got or '空'}（期望 {expected}）")
    return problems


async def run(path: Path | None = None, limit: int | None = None) -> SuiteResult:
    data = load_json(path or DATA_PATH)
    cases = data["cases"][: limit or None]
    result = SuiteResult(
        suite="truth",
        version=data.get("version", ""),
        meta={"cases": len(cases), "mode": "live", "batch": _BATCH},
    )
    passed = cover_total = cover_hit = 0
    for start in range(0, len(cases), _BATCH):
        chunk = cases[start:start + _BATCH]
        answers = await generate_answer_notes_batch(
            [{"question": c["question"]} for c in chunk]
        )
        for case, item in zip(chunk, answers):
            problems = check_answer(case, item)
            answer = _norm((item.get("summary") or "") + "".join(item.get("key_points") or []))
            for group in case.get("must_cover") or []:
                cover_total += 1
                alternatives = group if isinstance(group, list) else [group]
                if any(_norm(w) in answer for w in alternatives if w):
                    cover_hit += 1
            result.cases.append({
                "case": case["id"], "statuses": [not problems], "failures": problems,
            })
            if problems:
                result.failures.append({
                    "case": case["id"], "turn": "-", "check": "answer",
                    "expected": "要点齐全 / 篇幅与难度合规",
                    "got": "；".join(problems),
                })
            else:
                passed += 1
    result.metrics["case_pass_rate"] = pct(passed, len(cases))
    result.metrics["must_cover_recall"] = pct(cover_hit, cover_total)
    return result
