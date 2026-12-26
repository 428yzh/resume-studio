"""讲解评测：结构 / 档位映射 / 范围词 / 关键词 / 篇幅。

判据以确定性规则为主：标题、篇幅、关键词形态、必须提到的概念、禁止出现的口径。
不判事实对错（那需要另一个 judge）；先把「结构塌了 / 档位没吃到 / 范围跑偏」量出来。
"""
from __future__ import annotations

import re
from pathlib import Path

from app.services.ai_service import _deeper_level, _get_client, explain_topic

from .common import EVALS_DIR, SuiteResult, load_json, pct

DATA_PATH = EVALS_DIR / "explain" / "explain_cases.json"

_GENERIC_KEYWORDS = {"概述", "实践", "总结", "介绍", "原理", "核心概念", "基础知识"}
_DEFAULT_FORBIDDEN = ["作为 AI", "作为AI", "你说得对", "很好的问题"]
_LINK_RE = re.compile(r"\]\(https?://")
_MARKDOWN_RE = re.compile(r"[`*#\[\]]")


def _norm(text: str) -> str:
    return re.sub(r"\s+", "", (text or "").lower())


def _chars(text: str) -> int:
    return len(re.sub(r"\s+", "", text or ""))


def _effective_level(case: dict) -> str:
    """深入讲解（topic 非空）自动深一档；概述按原档位。"""
    level = case.get("required_level", "")
    return _deeper_level(level) if case.get("topic") else level


def _keyword_problem(keyword: str) -> str:
    if not keyword:
        return "空关键词"
    if len(keyword) > 30:
        return f"关键词过长：{keyword}"
    if _MARKDOWN_RE.search(keyword):
        return f"关键词含 markdown：{keyword}"
    if keyword in _GENERIC_KEYWORDS:
        return f"泛词：{keyword}"
    return ""


def check_explain(case: dict, output: str, keywords: list[str]) -> list[str]:
    """纯规则检查，返回失败原因（空 = 通过）。"""
    problems: list[str] = []
    text = output or ""
    if not text.strip():
        return ["输出为空"]
    if "AI 服务暂不可用" in text or "AI 服务未配置" in text:
        return ["AI 服务不可用"]

    if not text.lstrip().startswith("## "):
        problems.append("未以 ## 标题开头")

    expected = case.get("expect_level")
    if expected and _effective_level(case) != expected:
        problems.append(
            f"档位映射错误：{case.get('required_level')} → {_effective_level(case)}（期望 {expected}）"
        )

    chars = _chars(text)
    lo, hi = case.get("min_chars", 400), case.get("max_chars", 6000)
    if chars < lo:
        problems.append(f"篇幅 {chars} 字（低于 {lo}）")
    elif chars > hi:
        problems.append(f"篇幅 {chars} 字（高于 {hi}）")

    if case.get("mode") == "overview":
        if not (3 <= len(keywords) <= 6):
            problems.append(f"知识点关键词 {len(keywords)} 个（期望 3-6）")
        for keyword in keywords:
            bad = _keyword_problem(keyword)
            if bad:
                problems.append(bad)
    elif keywords:
        problems.append(f"深入讲解不应返回关键词：{keywords}")

    body = _norm(text)
    for group in case.get("must_mention") or []:
        alternatives = group if isinstance(group, list) else [group]
        if alternatives and not any(_norm(word) in body for word in alternatives if word):
            problems.append(f"未提到：{'/'.join(alternatives)}")

    for phrase in (case.get("must_not") or []) + _DEFAULT_FORBIDDEN:
        if _norm(phrase) in body:
            problems.append(f"出现禁止口径：{phrase}")

    if not case.get("allow_links") and _LINK_RE.search(text):
        problems.append("正文出现链接（应交给资源推荐）")

    return problems


async def run(path: Path | None = None, limit: int | None = None) -> SuiteResult:
    data = load_json(path or DATA_PATH)
    if _get_client() is None:
        raise RuntimeError(
            "没有可用的 AI 客户端：请先配置 DEEPSEEK_API_KEY（或检查 AI_ENABLED）。"
        )
    cases = data["cases"][: limit or None]
    result = SuiteResult(
        suite="explain",
        version=data.get("version", ""),
        meta={"cases": len(cases), "mode": "live"},
    )

    passed = title_ok = length_ok = level_ok = no_link_ok = 0
    kw_cases = kw_present = kw_plain = 0
    scope_total = scope_hit = 0

    for case in cases:
        result_data = await explain_topic(
            skill_name=case["skill_name"],
            step_title=case.get("step_title", ""),
            step_description=case.get("step_description", ""),
            topic=case.get("topic", ""),
            step_type=case.get("step_type", "concept"),
            required_level=case.get("required_level", "了解"),
            learner_background=case.get("learner_background", ""),
            graph_block=case.get("graph_block", ""),
            step_number=case.get("step_number", 0),
            user_topic=case.get("user_topic", False),
        )
        output = result_data.get("explanation") or ""
        keywords = result_data.get("topic_keywords") or []
        problems = check_explain(case, output, keywords)

        if output.lstrip().startswith("## "):
            title_ok += 1
        chars = _chars(output)
        if case.get("min_chars", 400) <= chars <= case.get("max_chars", 6000):
            length_ok += 1
        if _effective_level(case) == case.get("expect_level"):
            level_ok += 1
        if not _LINK_RE.search(output):
            no_link_ok += 1
        if case.get("mode") == "overview":
            kw_cases += 1
            if 3 <= len(keywords) <= 6:
                kw_present += 1
            if keywords and not any(_keyword_problem(k) for k in keywords):
                kw_plain += 1
        body = _norm(output)
        for group in case.get("must_mention") or []:
            alternatives = group if isinstance(group, list) else [group]
            scope_total += 1
            if any(_norm(word) in body for word in alternatives if word):
                scope_hit += 1

        result.cases.append({
            "case": case["id"], "statuses": [not problems], "failures": problems,
        })
        if problems:
            result.failures.append({
                "case": case["id"], "turn": "-", "check": "explain",
                "expected": "结构 / 档位 / 范围词 / 关键词 / 篇幅",
                "got": "；".join(problems) + f" | 输出：{output[:160]}",
            })
        else:
            passed += 1

    result.metrics["case_pass_rate"] = pct(passed, len(cases))
    result.metrics["title_rate"] = pct(title_ok, len(cases))
    result.metrics["length_ok_rate"] = pct(length_ok, len(cases))
    result.metrics["level_mapping_rate"] = pct(level_ok, len(cases))
    result.metrics["no_link_rate"] = pct(no_link_ok, len(cases))
    result.metrics["keyword_present_rate"] = pct(kw_present, kw_cases)
    result.metrics["keyword_plain_rate"] = pct(kw_plain, kw_cases)
    result.metrics["scope_terms_rate"] = pct(scope_hit, scope_total)
    return result
