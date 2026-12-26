"""讲解评测器自身的规则单测（不调模型）。"""
from scripts.evaluators.explain import _effective_level, check_explain


def _case(**overrides):
    base = {
        "mode": "overview",
        "required_level": "了解",
        "expect_level": "了解",
        "min_chars": 10,
        "max_chars": 1000,
        "must_mention": [["Series"]],
        "must_not": [],
    }
    base.update(overrides)
    return base


def test_check_explain_passes_valid_overview():
    output = "## 单元标题\n\nSeries 是带索引的一维数组。\n### 学完能做什么\n能解释索引。"
    assert check_explain(_case(), output, ["Series", "索引", "对齐"]) == []


def test_check_explain_rejects_missing_or_messy_keywords():
    output = "## 单元标题\n\nSeries 是带索引的一维数组。"
    problems = check_explain(_case(), output, ["Series"])
    assert any("3-6" in p for p in problems)

    problems = check_explain(_case(), output, ["`Series`", "概述", "索引"])
    assert any("markdown" in p for p in problems)
    assert any("泛词" in p for p in problems)


def test_check_explain_topic_has_no_keywords_and_deepens_level():
    case = _case(mode="topic", topic="Series", expect_level="熟悉")
    assert _effective_level(case) == "熟悉"
    problems = check_explain(case, "## Series\n\n正文", ["Series"])
    assert any("不应返回关键词" in p for p in problems)


def test_check_explain_rejects_links_and_forbidden_phrases():
    output = "## Series\n\n参考 [文档](https://example.com)。你说得对。"
    problems = check_explain(_case(), output, ["Series", "索引", "对齐"])
    assert any("链接" in p for p in problems)
    assert any("你说得对" in p for p in problems)


def test_check_explain_must_mention_accepts_alternatives():
    case = _case(must_mention=[["Series", "序列"]])
    output = "## 单元\n\n序列是带索引的一维数组。"
    assert check_explain(case, output, ["序列", "索引", "对齐"]) == []


def test_check_explain_reports_level_mapping_mismatch():
    case = _case(mode="topic", topic="Series", expect_level="精通")
    problems = check_explain(case, "## Series\n\n正文", ["Series", "索引", "对齐"])
    assert any("档位映射错误" in p for p in problems)
