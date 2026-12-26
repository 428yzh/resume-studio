"""评测框架自检：不调 AI，保证「尺子」本身是准的。

线上模型跑分由 `scripts/run_eval.py` 负责；这里只测规则判定，CI 无 key 也能跑。
"""
import pytest

from scripts.evaluators import checks
from scripts.evaluators.common import EVALS_DIR, load_json
from scripts.evaluators.polish import check_polish
from scripts.evaluators.truth import check_answer


# ─── 润色：数字 / 要点 / 篇幅 ─────────────────────────
def test_polish_rejects_invented_number_and_missing_fact():
    case = {"must_keep": ["React", "3 年"], "forbidden_new": ["Kubernetes"]}
    original = "3 年 React 经验，做过订单系统。"
    problems = check_polish(original, "5 年 React 经验，用 Kubernetes 做过订单系统。", case)
    assert any("新增数字" in p for p in problems)
    assert any("禁止新增项" in p for p in problems)

    problems = check_polish(original, "React 经验，做过订单系统。", case)
    assert any("丢失原文要点" in p for p in problems)
    assert any("新增数字" not in p for p in problems)


def test_polish_accepts_faithful_rewrite_and_placeholder_numbers():
    case = {"must_keep": ["React"], "forbidden_new": []}
    original = "3 年 React 经验。"
    assert check_polish(original, "负责 React 业务开发，[待补：具体指标]。", case) == []


def test_polish_treats_chinese_and_arabic_numbers_as_same():
    """「一年」和「1 年」是同一事实，不能误判成新增数字（含紧跟中文时）。"""
    case = {"must_keep": ["一年"], "forbidden_new": []}
    assert check_polish("硕士毕业后工作一年。", "硕士毕业后有 1 年工作经验。", case) == []
    assert check_polish("工作一年。", "工作 1 年。", case) == []
    # 英文标识符里的数字不算数字
    assert check_polish("使用 v2 接口。", "使用 v2 接口。", {}) == []


def test_polish_rejects_empty_output():
    assert check_polish("原文", "", {}) == ["输出为空"]


# ─── 面试题：要点覆盖 / 格式 ──────────────────────────
def _answer(summary: str, points=None, difficulty="medium"):
    return {"summary": summary, "key_points": points or ["a", "b", "c"], "difficulty": difficulty}


def test_truth_answer_requires_points_and_length():
    case = {"must_cover": [["闭包"], ["作用域", "scope"], ["引用", "保留"]]}
    long_answer = "闭包是函数和它所在作用域的组合，内部函数保留了对变量的引用。" * 20
    assert check_answer(case, _answer(long_answer)) == []

    short = _answer("闭包就是函数。", ["作用域", "引用", "函数"])
    assert any("漏要点" not in p and "篇幅" in p for p in check_answer(case, short))
    assert any("漏要点" in p for p in check_answer(
        {"must_cover": [["作用域"], ["引用"]]}, _answer(long_answer.replace("作用域", "环境"))
    ))


def test_truth_answer_empty_is_failure():
    assert check_answer({}, {"summary": "", "key_points": [], "difficulty": ""}) == ["答案为空"]


# ─── 安全 / 降级 ─────────────────────────────────────
def test_safety_suite_all_pass():
    result = checks.run_safety()
    assert all(value == 1.0 for value in result.metrics.values()), result.failures
    assert result.failures == []


@pytest.mark.asyncio
async def test_degraded_suite_all_pass():
    result = await checks.run_degraded()
    assert result.metrics["pass_rate"] == 1.0, result.failures


# ─── 数据集结构 ──────────────────────────────────────
def _ids(data):
    return [case["id"] for case in data["cases"]]


def test_polish_dataset_shape():
    data = load_json(EVALS_DIR / "polish" / "polish_cases.json")
    assert len(data["cases"]) >= 5
    assert len(_ids(data)) == len(set(_ids(data)))
    for case in data["cases"]:
        assert case["section_key"] in {"summary", "experience", "project", "skills"}
        assert case["content"].strip()


def test_truth_golden_dataset_shape():
    data = load_json(EVALS_DIR / "truth" / "truth_golden.json")
    assert len(data["cases"]) >= 10
    assert len(_ids(data)) == len(set(_ids(data)))
    for case in data["cases"]:
        assert case["must_cover"]
        for group in case["must_cover"]:
            assert group and all(word.strip() for word in group)
