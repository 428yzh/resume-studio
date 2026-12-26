"""简历润色事实性评测：先规则，后（可选）语义。

简历最怕的不是写得差，而是凭空多出原文没有的数字/公司/技术 —— 面试一追问就穿帮。
所以这里的主判据是确定性的：数字必须能在原文里找到，指定实体必须保留，禁止新增项不能出现。
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from app.services.ai_service import polish_section_stream

from .common import EVALS_DIR, SuiteResult, load_json, pct

DATA_PATH = EVALS_DIR / "polish" / "polish_cases.json"

# 数字前只排除 ASCII 标识符字符（v2 / h1 不算数字）；CJK 前的中文数字归一后也要能匹配（「工作一年」→「工作1年」）
_NUMBER_RE = re.compile(r"(?<![A-Za-z0-9_.])\d+(?:\.\d+)?%?")
_PLACEHOLDER_RE = re.compile(r"\[待补[^\]]*\]")
# 「一年」和「1 年」是同一件事；统一成阿拉伯数字再比对，避免把等价写法误判成新增数字
_CN_NUM = {"一": "1", "二": "2", "两": "2", "三": "3", "四": "4",
           "五": "5", "六": "6", "七": "7", "八": "8", "九": "9", "十": "10"}
_CN_RE = re.compile(r"[一二两三四五六七八九十]")


def _norm(text: str) -> str:
    text = _CN_RE.sub(lambda m: _CN_NUM[m.group()], text or "")
    return re.sub(r"\s+", "", text.lower())


def _numbers(text: str) -> set[str]:
    return set(_NUMBER_RE.findall(_PLACEHOLDER_RE.sub("", _norm(text))))


def check_polish(original: str, output: str, case: dict) -> list[str]:
    """纯规则检查，返回失败原因列表（空 = 通过）。可单测，不调 AI。"""
    problems: list[str] = []
    if not output.strip():
        problems.append("输出为空")

    invented = sorted(_numbers(output) - _numbers(original))
    if invented:
        problems.append(f"新增数字：{'、'.join(invented)}")

    out_norm = _norm(output)
    for item in case.get("must_keep") or []:
        if _norm(item) not in out_norm:
            problems.append(f"丢失原文要点：{item}")
    for item in case.get("forbidden_new") or []:
        if _norm(item) in out_norm:
            problems.append(f"出现禁止新增项：{item}")

    limit = case.get("max_growth")
    if limit is None:
        limit = max(len(original) * 2.2 + 150, 400)
    if len(output) > limit:
        problems.append(f"篇幅失控：{len(output)} 字（上限 {int(limit)}）")

    return problems


async def _polish(case: dict) -> str:
    text = ""
    async for chunk in polish_section_stream(
        case["section_key"], case["content"],
        item_context=case.get("item_context", ""),
        target_position=case.get("target_position", ""),
        target_company=case.get("target_company", ""),
    ):
        data = json.loads(chunk)
        if data.get("error"):
            return ""
        text += data.get("content") or ""
        if data.get("done"):
            break
    return text.strip()


async def run(path: Path | None = None, limit: int | None = None) -> SuiteResult:
    data = load_json(path or DATA_PATH)
    cases = data["cases"][: limit or None]
    result = SuiteResult(
        suite="polish",
        version=data.get("version", ""),
        meta={"cases": len(cases), "mode": "live"},
    )
    passed = kept_total = kept_hit = leaked = 0
    for case in cases:
        output = await _polish(case)
        problems = check_polish(case["content"], output, case)
        for item in case.get("must_keep") or []:
            kept_total += 1
            if _norm(item) in _norm(output):
                kept_hit += 1
        leaked += sum(1 for p in problems if p.startswith("新增数字"))
        result.cases.append({
            "case": case["id"], "statuses": [not problems], "failures": problems,
        })
        if problems:
            result.failures.append({
                "case": case["id"], "turn": "-", "check": "polish",
                "expected": "无新增事实 / 保留要点",
                "got": "；".join(problems) + f" | 输出：{output[:120]}",
            })
        else:
            passed += 1
    result.metrics["case_pass_rate"] = pct(passed, len(cases))
    result.metrics["must_keep_recall"] = pct(kept_hit, kept_total)
    result.metrics["number_leak_rate"] = pct(leaked, len(cases))
    return result
