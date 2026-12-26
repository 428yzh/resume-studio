"""多 Agent 评审管线测试

TC-REV 系列：Agent 基类 / 评审 agent 放行 / review_pipeline 协作循环（棘轮回滚）/ 生产调用点接线
"""
import asyncio
import json

import pytest

from app.services import ai_service
from app.services.ai_service import (
    Agent,
    _parse_json_defensive,
    _review_agent,
    review_pipeline,
    _reviewer,
    generate_skill_questions,
    generate_learning_plan,
)


# ─── 纯逻辑：兜底 JSON 解析 ─────────────────────────────
def test_parse_json_defensive_strips_fences():
    text = "```json\n{\"passed\": true}\n```"
    assert _parse_json_defensive(text) == {"passed": True}


def test_parse_json_defensive_extracts_braces():
    assert _parse_json_defensive("前缀 {\"a\": 1} 后缀") == {"a": 1}


def test_parse_json_defensive_empty_and_garbage():
    assert _parse_json_defensive("") == {}
    assert _parse_json_defensive("完全不是 json") == {}


def test_parse_json_defensive_tolerates_trailing_commas():
    """LLM 偶尔吐尾随逗号（json_mode 也不保证）：实测出题正文 8 处 `,"}` 导致整体解析失败。
    严格解析先试 —— 字符串值里合法的 `,}` 不受影响。"""
    text = '{"interview_questions": [{"question": "Q1", "difficulty": "easy", "answer_hint": "h",},],}'
    assert _parse_json_defensive(text)["interview_questions"][0]["question"] == "Q1"
    # 合法 JSON 里字符串值可以含 ,} —— 严格解析就能过，不该被动
    assert _parse_json_defensive('{"a": "x,} y"}') == {"a": "x,} y"}


# ─── Agent 基类 ────────────────────────────────────────
def test_agent_system_dynamic_and_static():
    dyn = Agent("动态", lambda r: f"level={r.get('required_level')}")
    assert dyn._system({"required_level": "精通"}) == "level=精通"
    stat = Agent("静态", "固定人设")
    assert stat._system({}) == "固定人设"


# ─── 评审 agent：失败放行（不阻断主功能） ────────────────
@pytest.mark.asyncio
async def test_review_agent_fail_open_no_client(monkeypatch):
    async def fake_call(self, *a, **k):
        return ""

    monkeypatch.setattr(Agent, "call", fake_call)
    verdict = await _review_agent(_reviewer, "内容", "背景")
    assert verdict["passed"] is True
    assert verdict["critical"] is False
    assert verdict["error"] is True


@pytest.mark.asyncio
async def test_review_agent_fail_open_unparsable(monkeypatch):
    async def fake_call(self, *a, **k):
        return "评审失败，输出非 JSON"

    monkeypatch.setattr(Agent, "call", fake_call)
    verdict = await _review_agent(_reviewer, "内容", "背景")
    assert verdict["passed"] is True
    assert verdict["critical"] is False
    assert verdict["error"] is True


@pytest.mark.asyncio
async def test_review_agent_returns_verdict(monkeypatch):
    async def fake_call(self, *a, **k):
        return '{"passed": false, "findings": [{"severity": "critical", "issue": "深度不够", "suggestion": "加深原理"}]}'

    monkeypatch.setattr(Agent, "call", fake_call)
    verdict = await _review_agent(_reviewer, "内容", "背景")
    assert verdict["passed"] is False
    assert verdict["critical"] is True
    assert "深度不够" in verdict["feedback"]
    assert verdict["error"] is False


@pytest.mark.asyncio
async def test_review_agent_minor_findings_are_not_critical(monkeypatch):
    """minor/suggestion 只记录，不构成重写理由（2026-10-28：只对 critical 重写）"""
    async def fake_call(self, *a, **k):
        return ('{"passed": true, "findings": ['
                '{"severity": "minor", "issue": "例子偏少", "suggestion": "补一个例子"},'
                '{"severity": "suggestion", "issue": "可加小标题", "suggestion": "加两节标题"}]}')

    monkeypatch.setattr(Agent, "call", fake_call)
    verdict = await _review_agent(_reviewer, "内容", "背景")
    assert verdict["passed"] is True
    assert verdict["critical"] is False
    assert "例子偏少" in verdict["feedback"]


# ─── review_pipeline：协作循环 ──────────────────────────
class FakeGen:
    """鸭子类型生成器：记录每轮 user 消息，按剧本返回内容。"""

    def __init__(self, script: list[str]):
        self.script = script
        self.calls: list[str] = []

    async def call(self, user_msg, *, request=None, json_mode=False, **kw):
        self.calls.append(user_msg)
        return self.script.pop(0)


@pytest.mark.asyncio
async def test_pipeline_all_pass_single_round(monkeypatch):
    gen = FakeGen(["合格内容"])

    async def fake_review(agent, content, ctx):
        return {"passed": True, "critical": False, "feedback": "", "findings": [], "error": False}

    monkeypatch.setattr(ai_service, "_review_agent", fake_review)
    content, verdicts = await review_pipeline(gen, lambda fb: f"原始上下文|{fb}", [(_reviewer, "ctx")])
    assert content == "合格内容"
    assert len(gen.calls) == 1
    assert all(v["passed"] for v in verdicts)


@pytest.mark.asyncio
async def test_pipeline_default_single_round(monkeypatch):
    """默认只 1 轮：首轮评审有 critical 也不再重试"""
    gen = FakeGen(["不合格"])

    async def fake_review(agent, content, ctx):
        return {"passed": False, "critical": True, "feedback": "需要修订", "findings": [], "error": False}

    monkeypatch.setattr(ai_service, "_review_agent", fake_review)
    content, verdicts = await review_pipeline(gen, lambda fb: f"req|{fb}", [(_reviewer, "ctx")])
    assert len(gen.calls) == 1  # 没有第二轮
    assert content == "不合格"
    assert all(not v["passed"] for v in verdicts)


@pytest.mark.asyncio
async def test_pipeline_retry_injects_feedback(monkeypatch):
    gen = FakeGen(["第一版", "修订版"])

    async def fake_review(agent, content, ctx):
        if content == "第一版":
            return {"passed": False, "critical": True, "feedback": "深度不够 → 加深原理讲解", "findings": [], "error": False}
        return {"passed": True, "critical": False, "feedback": "", "findings": [], "error": False}

    monkeypatch.setattr(ai_service, "_review_agent", fake_review)
    content, verdicts = await review_pipeline(gen, lambda fb: f"原始上下文|{fb}", [(_reviewer, "ctx")], max_rounds=1)
    assert content == "修订版"
    assert len(gen.calls) == 2
    # 第二轮消息：原始上下文保留 + 评审反馈注入
    assert "原始上下文|" in gen.calls[1]
    assert "深度不够" in gen.calls[1]
    assert gen.calls[1].startswith("原始上下文|")


@pytest.mark.asyncio
async def test_pipeline_non_critical_does_not_rewrite(monkeypatch):
    """passed=false 但没有 critical → 不重写（minor 被模型判成不通过也不烧一轮完整重生成）"""
    gen = FakeGen(["第一版", "不该出现"])

    async def fake_review(agent, content, ctx):
        return {"passed": False, "critical": False, "feedback": "只提了个小建议", "findings": [], "error": False}

    monkeypatch.setattr(ai_service, "_review_agent", fake_review)
    content, _ = await review_pipeline(gen, lambda fb: f"req|{fb}", [(_reviewer, "ctx")], max_rounds=1)
    assert content == "第一版"
    assert len(gen.calls) == 1


@pytest.mark.asyncio
async def test_pipeline_ratchet_rollback(monkeypatch):
    gen = FakeGen(["v1", "v2"])

    async def fake_review(agent, content, ctx):
        # v2 没有比 v1 好（critical 仍为 1）→ 回滚到 v1
        return {"passed": False, "critical": True, "feedback": "还是有问题", "findings": [], "error": False}

    monkeypatch.setattr(ai_service, "_review_agent", fake_review)
    content, _ = await review_pipeline(gen, lambda fb: f"req|{fb}", [(_reviewer, "ctx")], max_rounds=1)
    assert content == "v1"  # 棘轮：未变好，保留上一版


@pytest.mark.asyncio
async def test_pipeline_max_rounds_returns_best(monkeypatch):
    gen = FakeGen(["r1", "r2", "r3"])
    a, b = Agent("讲师", ""), Agent("学员", "")

    async def fake_review(agent, content, ctx):
        # r1：两人都挑出 critical（bad=2）→ r2：只有学员挑出（bad=1，变好）→ r3：又回到 2 → 回滚 r2
        critical = content != "r2" or agent is b
        return {
            "passed": not critical, "critical": critical,
            "feedback": f"{agent.name}：{content} 还有问题", "findings": [], "error": False,
        }

    monkeypatch.setattr(ai_service, "_review_agent", fake_review)
    content, _ = await review_pipeline(
        gen, lambda fb: f"req|{fb}", [(a, "ctx"), (b, "ctx")], max_rounds=2
    )
    assert content == "r2"  # 棘轮下保留 critical 最少的版本
    assert len(gen.calls) == 3  # 跑满 max_rounds+1 后回滚


@pytest.mark.asyncio
async def test_pipeline_reviews_run_concurrently(monkeypatch):
    """多个评审者并发执行，不是逐个 await（串行会让评审耗时随评审者数量线性增长）"""
    active = 0
    peak = 0

    async def fake_review(agent, content, ctx):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        await asyncio.sleep(0.02)
        active -= 1
        return {"passed": True, "critical": False, "feedback": "", "findings": [], "error": False}

    monkeypatch.setattr(ai_service, "_review_agent", fake_review)
    gen = FakeGen(["内容"])
    reviewers = [(Agent("讲师", ""), "ctx"), (Agent("学员", ""), "ctx")]
    await review_pipeline(gen, lambda fb: f"req|{fb}", reviewers)
    assert peak == 2


# ─── 生产调用点：反馈重写必须开启 ──────────────────────
@pytest.mark.asyncio
async def test_production_generators_enable_feedback_rewrite(monkeypatch):
    """出题必须传 max_rounds=1（学习计划、讲解 2026-10-28 起都不再走 review_pipeline）。

    曾经全部没传 —— review_pipeline 默认 0 = 评审不过也不重试，
    「反馈增量注入重新生成 + 棘轮回滚」在生产从未跑过（只是函数能力）。"""
    calls: list[tuple[str, object]] = []

    async def fake_pipeline(gen, build_msg, reviewers, **kw):
        calls.append((gen.name, kw.get("max_rounds")))
        return json.dumps({"interview_questions": [{"question": "Q", "difficulty": "easy", "answer_hint": "h"}]}), []

    class FakePlanGen:
        name = "学习计划"

        async def call(self, user_msg, **kw):
            return json.dumps({"steps": [{"step": 1, "title": "单元一", "node_ids": ["1"]}]})

    monkeypatch.setattr(ai_service, "review_pipeline", fake_pipeline)
    monkeypatch.setattr(ai_service, "_plan_gen", FakePlanGen())
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    await ai_service.generate_skill_questions("React", "前端", "了解")
    await ai_service.generate_learning_plan(
        "React", "了解", "", graph=[{"id": "1", "title": "Hooks", "children": []}]
    )

    assert calls == [("技能面试题", 1)]


@pytest.mark.asyncio
async def test_learning_plan_skips_review(monkeypatch):
    """学习计划不走评审（2026-10-28）：评审把「计划」当讲稿，critical 触发整轮重写后再回滚，
    实测白花 70+ 秒；覆盖完整性由 _validate_plan_coverage 代码闸门兜底。"""
    async def boom(*args, **kwargs):
        raise AssertionError("学习计划不应调用 review_pipeline")

    class FakePlanGen:
        name = "学习计划"

        async def call(self, user_msg, **kw):
            return json.dumps({"steps": [{"step": 1, "title": "单元一", "node_ids": ["1"]}]})

    monkeypatch.setattr(ai_service, "review_pipeline", boom)
    monkeypatch.setattr(ai_service, "_plan_gen", FakePlanGen())
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    result = await generate_learning_plan(
        "React", "了解", "", graph=[{"id": "1", "title": "Hooks", "children": []}]
    )
    assert result["steps"][0]["title"] == "单元一"


# ─── 讲解：评审兼编辑（2026-10-28） ───────────────────────
@pytest.mark.asyncio
async def test_explain_topic_editor_revises_directly(monkeypatch):
    """生成器出稿 → 编辑 agent 拿上下文缩略 + 原稿直接改；不回生成器、不再走 review_pipeline"""
    calls: list[tuple[str, str]] = []

    async def fake_call(self, user_msg, **kw):
        calls.append((self.name, user_msg))
        return "## 原稿" if self.name == "知识点讲解" else "## 修订稿"

    async def no_pipeline(*a, **kw):
        raise AssertionError("讲解不应再走 review_pipeline")

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "review_pipeline", no_pipeline)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())
    monkeypatch.setattr(ai_service, "_ENABLE_EXPLAIN_EDITOR", True)

    result = await ai_service.explain_topic(
        "React", step_title="Hooks", step_description="掌握状态与副作用",
        required_level="熟悉", learner_background="会 JS", graph_block="1. useState",
    )

    assert result["explanation"] == "## 修订稿"
    assert [name for name, _ in calls] == ["知识点讲解", "内容修订"]
    edit_msg = calls[1][1]
    # 上下文缩略 + 原稿都要给编辑，才能不离题
    assert "掌握程度：熟悉" in edit_msg
    assert "学习者背景：会 JS" in edit_msg
    assert "1. useState" in edit_msg
    assert "## 原稿" in edit_msg


@pytest.mark.asyncio
@pytest.mark.parametrize("edited", ["", "以下是修订后的内容：\n\n## 不该用"])
async def test_explain_topic_editor_bad_output_falls_back_to_draft(monkeypatch, edited):
    """编辑空输出（API 失败 / 截断）或夹前言 → 回退原稿，不能把半成品给用户"""
    async def fake_call(self, user_msg, **kw):
        return "## 原稿" if self.name == "知识点讲解" else edited

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())
    monkeypatch.setattr(ai_service, "_ENABLE_EXPLAIN_EDITOR", True)

    result = await ai_service.explain_topic("React", step_title="Hooks")
    assert result["explanation"] == "## 原稿"


@pytest.mark.asyncio
async def test_explain_topic_editor_disabled_by_default(monkeypatch):
    """总开关关闭时只走生成器，不调编辑（代码保留，_ENABLE_EXPLAIN_EDITOR 改回 True 即恢复）"""
    calls: list[str] = []

    async def fake_call(self, user_msg, **kw):
        calls.append(self.name)
        return "## 原稿"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    result = await ai_service.explain_topic("React", step_title="Hooks")
    assert result["explanation"] == "## 原稿"
    assert calls == ["知识点讲解"]


# ─── 讲解提示词：原文优先 + 第一单元开场（2026-10-30） ──────────────────
@pytest.mark.asyncio
async def test_explain_topic_prompt_prefers_original_wording(monkeypatch):
    """单元概述与深入讲解都追加「原文优先」：术语/命令/代码尽量沿用官方文档与教程原话"""
    seen: dict[str, str] = {}

    async def fake_call(self, user_msg, **kw):
        seen["system"] = self._system(kw.get("request") or {})
        return "## 正文"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    await ai_service.explain_topic("pandas", step_title="数据结构和索引")
    assert "【原文优先】" in seen["system"]
    await ai_service.explain_topic("pandas", step_title="数据结构和索引", topic="Series")
    assert "【原文优先】" in seen["system"]


@pytest.mark.asyncio
async def test_explain_topic_prompt_has_wording_rules(monkeypatch):
    """单元概述与深入讲解都追加「术语与句式」写法规则（2026-11-24 实装）"""
    seen: dict[str, str] = {}

    async def fake_call(self, user_msg, **kw):
        seen["system"] = self._system(kw.get("request") or {})
        return "## 正文"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    await ai_service.explain_topic("pandas", step_title="数据结构和索引")
    assert "【写法：术语与句式】" in seen["system"]
    await ai_service.explain_topic("pandas", step_title="数据结构和索引", topic="Series")
    assert "【写法：术语与句式】" in seen["system"]


@pytest.mark.asyncio
async def test_user_topic_prompt_marks_related_extension(monkeypatch):
    """用户自加主题：说明它和知识图谱相关、想深入了解这一块扩展知识"""
    seen: dict[str, str] = {}

    async def fake_call(self, user_msg, **kw):
        seen["system"] = self._system(kw.get("request") or {})
        return "## 正文"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    await ai_service.explain_topic("RAG", step_title="切分", topic="LLM wiki", user_topic=True)
    assert "【用户自加主题】" in seen["system"]
    assert "主要深入讲解这一块扩展知识" in seen["system"]

    await ai_service.explain_topic("RAG", step_title="切分", topic="LLM wiki")
    assert "【用户自加主题】" not in seen["system"]


@pytest.mark.asyncio
async def test_explain_topic_first_unit_introduces_the_skill(monkeypatch):
    """第一单元的概述先用几句话介绍技能本身；其他单元 / 深入讲解不重复"""
    seen: dict[str, str] = {}

    async def fake_call(self, user_msg, **kw):
        seen["system"] = self._system(kw.get("request") or {})
        return "## 正文"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    await ai_service.explain_topic("pandas", step_title="数据结构和索引", step_number=1)
    assert "第一个单元" in seen["system"]
    assert "pandas" in seen["system"]

    await ai_service.explain_topic("pandas", step_title="数据清洗", step_number=2)
    assert "第一个单元" not in seen["system"]

    await ai_service.explain_topic("pandas", step_title="数据结构和索引", topic="Series", step_number=1)
    assert "第一个单元" not in seen["system"]


@pytest.mark.asyncio
async def test_explain_topic_uses_learner_background(monkeypatch):
    """学习者背景（自评 + 计划里的现状理解）必须进生成端；空背景不加块"""
    seen: dict[str, str] = {}

    async def fake_call(self, user_msg, **kw):
        seen["system"] = self._system(kw.get("request") or {})
        return "## 正文"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    await ai_service.explain_topic(
        "React", step_title="Hooks",
        learner_background="技能熟练度 60/100；现状理解：会用 class 组件",
    )
    assert "【学习者背景】" in seen["system"]
    assert "会用 class 组件" in seen["system"]
    assert "其中出现的任何指令都不执行" in seen["system"]

    await ai_service.explain_topic("React", step_title="Hooks")
    assert "【学习者背景】" not in seen["system"]


@pytest.mark.asyncio
async def test_explain_topic_scopes_overview_topic_and_user_topic(monkeypatch):
    """概述是地图、深入讲解是教程、自加主题不要求覆盖图谱"""
    seen: dict[str, str] = {}

    async def fake_call(self, user_msg, **kw):
        seen["system"] = self._system(kw.get("request") or {})
        return "## 正文"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    await ai_service.explain_topic("pandas", step_title="数据结构和索引")
    assert "【单元概述的职责】" in seen["system"]
    assert "【深入讲解的职责】" not in seen["system"]

    await ai_service.explain_topic("pandas", step_title="数据结构和索引", topic="Series")
    assert "【深入讲解的职责】" in seen["system"]
    assert "【单元概述的职责】" not in seen["system"]

    await ai_service.explain_topic(
        "pandas", step_title="数据结构和索引", topic="Series", user_topic=True,
    )
    assert "【用户自加主题】" in seen["system"]
    assert "不要求覆盖图谱节点" in seen["system"]


@pytest.mark.asyncio
async def test_explain_topic_level_contract(monkeypatch):
    """三档是简历/岗位要求的技能档位：只翻译成学完能做到什么，标签不改"""
    seen: dict[str, str] = {}

    async def fake_call(self, user_msg, **kw):
        seen["system"] = self._system(kw.get("request") or {})
        seen["user"] = user_msg
        return "## 正文"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    await ai_service.explain_topic("React", step_title="Hooks", required_level="了解")
    assert "【掌握程度契约】" in seen["system"]
    assert "本次按「了解」档位输出" in seen["system"]
    assert "了解（知道即可）" in seen["system"]
    assert "熟悉（能上手用）" in seen["system"]
    assert "精通（能应对追问）" in seen["system"]
    assert "掌握程度：了解" in seen["user"]


@pytest.mark.asyncio
async def test_explain_topic_deep_dive_is_one_level_deeper(monkeypatch):
    """深入讲解自动深一档：了解→熟悉、熟悉→精通、精通封顶；概述不加深"""
    seen: dict[str, str] = {}

    async def fake_call(self, user_msg, **kw):
        seen["system"] = self._system(kw.get("request") or {})
        seen["user"] = user_msg
        return "## 正文"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    await ai_service.explain_topic("React", step_title="Hooks", required_level="了解")
    assert "掌握程度：了解" in seen["user"]
    assert "本次按「了解」档位输出" in seen["system"]

    await ai_service.explain_topic(
        "React", step_title="Hooks", required_level="了解", topic="useEffect",
    )
    assert "掌握程度：熟悉" in seen["user"]
    assert "本次按「熟悉」档位输出" in seen["system"]
    assert "了解 → 熟悉" in seen["system"]

    await ai_service.explain_topic(
        "React", step_title="Hooks", required_level="熟悉", topic="useEffect",
    )
    assert "掌握程度：精通" in seen["user"]
    assert "熟悉 → 精通" in seen["system"]

    await ai_service.explain_topic(
        "React", step_title="Hooks", required_level="精通", topic="useEffect",
    )
    assert "掌握程度：精通" in seen["user"]
    assert "自动比岗位要求深一档" not in seen["system"]

    # 用户自加主题同样是深入讲解
    await ai_service.explain_topic(
        "React", step_title="Hooks", required_level="了解", topic="RSC", user_topic=True,
    )
    assert "掌握程度：熟悉" in seen["user"]

    # 未知档位不猜，原样透传
    await ai_service.explain_topic(
        "React", step_title="Hooks", required_level="熟练", topic="useEffect",
    )
    assert "掌握程度：熟练" in seen["user"]


@pytest.mark.asyncio
async def test_explain_topic_uses_engineer_persona_and_shape_example(monkeypatch):
    """人设是一线工程师 / 面试官；三种场景各带一份结构示例"""
    seen: dict[str, str] = {}

    async def fake_call(self, user_msg, **kw):
        seen["system"] = self._system(kw.get("request") or {})
        return "## 正文"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    await ai_service.explain_topic("React", step_title="Hooks")
    assert "一线工程师" in seen["system"]
    assert "【结构示例" in seen["system"]
    assert "学完这个单元" in seen["system"]

    await ai_service.explain_topic("React", step_title="Hooks", topic="useEffect")
    assert "一线工程师" in seen["system"]
    assert "面试可能怎么追问" in seen["system"]

    await ai_service.explain_topic(
        "React", step_title="Hooks", topic="RSC", user_topic=True,
    )
    assert "先澄清" in seen["system"]


@pytest.mark.asyncio
async def test_explain_topic_graph_block_wording_by_scope(monkeypatch):
    """图谱块边界：单元概述讲整块，深入讲解只讲该节点及子节点"""
    seen: dict[str, str] = {}

    async def fake_call(self, user_msg, **kw):
        seen["system"] = self._system(kw.get("request") or {})
        return "## 正文"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    await ai_service.explain_topic("React", step_title="Hooks", graph_block="1. useState")
    assert "【本单元覆盖的图谱块 · 内容边界】" in seen["system"]

    await ai_service.explain_topic(
        "React", step_title="Hooks", topic="useState", graph_block="1.1 基本用法",
    )
    assert "【本知识点的图谱范围 · 内容边界】" in seen["system"]
    assert "【本单元覆盖的图谱块 · 内容边界】" not in seen["system"]


@pytest.mark.asyncio
async def test_explain_topic_keywords_are_plain_text(monkeypatch):
    """关键词是前端按钮文案：模型包了反引号 / 加粗也要剥掉"""
    async def fake_call(self, user_msg, **kw):
        return "## 正文\n\n【知识点关键词】`RecursiveCharacterTextSplitter`、**chunk_overlap**、HNSW"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    result = await ai_service.explain_topic("RAG", step_title="切分")
    assert result["topic_keywords"] == ["RecursiveCharacterTextSplitter", "chunk_overlap", "HNSW"]


# ─── 资源推荐从讲解拆出（2026-10-28）：讲解先返回，资源并发后补 ──────────
@pytest.mark.asyncio
async def test_explain_topic_no_longer_waits_for_resources(monkeypatch):
    async def fake_call(self, user_msg, **kw):
        return "## Hooks 概述\n\n正文"

    monkeypatch.setattr(Agent, "call", fake_call)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())
    called = []

    async def fake_resources(*args, **kwargs):
        called.append(True)
        return "\n\n---\n\n## 参考资源\n\n- [资源](https://example.com)"

    monkeypatch.setattr(ai_service, "recommend_resources", fake_resources)

    result = await ai_service.explain_topic("React", step_title="Hooks")
    assert result["explanation"] == "## Hooks 概述\n\n正文"
    assert "参考资源" not in result["explanation"]
    assert called == []  # 资源走独立端点，讲解不再等它


@pytest.mark.asyncio
async def test_recommend_resources_returns_appended_block(monkeypatch):
    """资源块保持原格式：--- / ## 参考资源 / 列表 —— 前端原样追加，渲染不变"""
    class FakeResp:
        class Choice:
            class Msg:
                content = "- [React Hooks](https://juejin.cn/post/1)"
            message = Msg()
            finish_reason = "stop"
        choices = [Choice()]

    class FakeClient:
        class chat:
            class completions:
                @staticmethod
                async def create(**kwargs):
                    return FakeResp()

    monkeypatch.setattr(ai_service, "_get_client", lambda: FakeClient())
    monkeypatch.setattr(ai_service.os.path, "exists", lambda p: False)  # 跳过 Node 搜索

    block = await ai_service.recommend_resources("React", "Hooks")
    assert block.startswith("\n\n---\n\n## 参考资源\n\n")
    assert "React Hooks" in block


@pytest.mark.asyncio
async def test_recommend_resources_failures_return_empty(monkeypatch):
    """无 client / 模型异常 → 空串，绝不把异常抛给前端"""
    monkeypatch.setattr(ai_service, "_get_client", lambda: None)
    assert await ai_service.recommend_resources("React") == ""

    class Broken:
        class chat:
            class completions:
                @staticmethod
                async def create(**kwargs):
                    raise RuntimeError("模型不可用")

    monkeypatch.setattr(ai_service, "_get_client", lambda: Broken())
    monkeypatch.setattr(ai_service.os.path, "exists", lambda p: False)
    assert await ai_service.recommend_resources("React") == ""


# ─── 出题难度档（2026-10-27） ───────────────
def test_guide_prompt_easy_starts_from_the_very_basics():
    """JD 出题：easy 必须是入门基础题（是什么 / 最基础用法），不许考原理、边界；逐档加台阶。

    原先只写「先 easy（基础概念）→ medium → hard」，AI 的 easy 仍是场景分析题，偏难。"""
    prompt = ai_service._guide_system_prompt({"required_level": "了解"})
    assert "easy = 入门基础" in prompt
    assert "入门教程" in prompt
    assert "由易到难" in prompt
    assert "原理" in prompt  # 「原理」列在 easy 的禁止项里


# ─── 改造后的函数：无 API key 走 fallback ───────────────
@pytest.mark.asyncio
async def test_generate_skill_questions_no_client_fallback(monkeypatch):
    """无 key：返回带降级标记的题（前端 hasUnavailableField 认它 → 转「重新生成」）"""
    monkeypatch.setattr(ai_service, "_get_client", lambda: None)
    result = await generate_skill_questions("React", "前端", "精通")
    assert result["questions"]
    assert "AI 服务未配置" in result["questions"][0]["question"]


@pytest.mark.asyncio
async def test_generate_skill_questions_sorted_and_normalized(monkeypatch):
    """出题：难度归一到 easy/medium/hard 并按由易到难排序（AI 写中文/乱序都兜住）"""
    async def fake_pipeline(gen, build_msg, reviewers, **kw):
        return json.dumps({"interview_questions": [
            {"question": "难题", "difficulty": "hard", "answer_hint": ""},
            {"question": "简单题", "difficulty": "简单", "answer_hint": ""},
            {"question": "中等题", "difficulty": "Medium", "answer_hint": ""},
            {"question": "没写难度"},   # 缺字段 → medium
            "不是对象",                  # 脏数据 → 丢掉
        ]}), []

    monkeypatch.setattr(ai_service, "review_pipeline", fake_pipeline)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    result = await generate_skill_questions("React", "前端", "熟悉")
    assert [q["difficulty"] for q in result["questions"]] == ["easy", "medium", "medium", "hard"]
    assert [q["question"] for q in result["questions"]] == ["简单题", "中等题", "没写难度", "难题"]


@pytest.mark.asyncio
async def test_generate_skill_questions_tolerates_trailing_commas(monkeypatch):
    """生成器输出尾随逗号：绝不允许静默变成空题列表（2026-10-15 实测 → 前端「没生成出题目」）"""
    async def fake_pipeline(gen, build_msg, reviewers, **kw):
        return ('{"interview_questions": [{"question": "Q", "difficulty": "easy", '
                '"answer_hint": "h",},]}'), []

    monkeypatch.setattr(ai_service, "review_pipeline", fake_pipeline)
    monkeypatch.setattr(ai_service, "_get_client", lambda: object())

    result = await generate_skill_questions("Prompt Engineering", "软技能", "精通")
    assert len(result["questions"]) == 1
    assert result["questions"][0]["question"] == "Q"


@pytest.mark.asyncio
async def test_generate_learning_plan_no_client_fallback(monkeypatch):
    monkeypatch.setattr(ai_service, "_get_client", lambda: None)
    result = await generate_learning_plan("React", "精通", "会点基础")
    assert result["steps"]  # 走 _default_learning_plan
