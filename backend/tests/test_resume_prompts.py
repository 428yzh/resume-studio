"""简历链路提示词的产品规则（好简历标准）：润色 / PDF 解析 / JD 分析。

只断言提示词里的产品约束文本，不调模型。
"""
import json
from types import SimpleNamespace

import pytest

from app.services import ai_service


class _FakeStream:
    def __init__(self, captured):
        self.captured = captured

    async def create(self, **kwargs):
        self.captured.update(kwargs)

        async def gen():
            yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content="改写后的内容"))])
            yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=""))])

        return gen()


class _FakeCompletion:
    def __init__(self, captured, content):
        self.captured = captured
        self.content = content

    async def create(self, **kwargs):
        self.captured.update(kwargs)
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=self.content), finish_reason="stop")],
            usage=None,
        )


def _client(completions):
    return SimpleNamespace(chat=SimpleNamespace(completions=completions))


@pytest.mark.asyncio
async def test_polish_prompt_contains_resume_quality_rules(monkeypatch):
    """润色提示词要服务「好简历」：相关性排序、关键词靠前、动词真实、不编目标岗位。"""
    captured = {}
    monkeypatch.setattr(ai_service, "_get_client", lambda: _client(_FakeStream(captured)))

    events = []
    async for chunk in ai_service.polish_section_stream(
        "experience",
        "参与订单模块开发，用 React 写了列表页，加载有点慢。",
        "公司：A；职位：前端工程师",
        "前端开发工程师",
        "某电商",
        jd_context="技术要求：React、TypeScript",
    ):
        events.append(json.loads(chunk))

    assert events[-1]["done"] is True
    system_prompt = captured["messages"][0]["content"]
    user_prompt = captured["messages"][1]["content"]
    assert "【好简历标准】" in system_prompt
    assert "关键词尽量靠前" in system_prompt
    assert "动词强度不能超过原文" in system_prompt
    assert "不要编造目标岗位" in system_prompt
    assert "【目标 JD】" in user_prompt and "React" in user_prompt
    assert "【原文】" in user_prompt


@pytest.mark.asyncio
async def test_skills_prompt_groups_by_domain_with_capability(monkeypatch):
    """技能描述按能力域分组、允许写技能通用能力，并接收简历项目 / 经历摘要作事实依据。"""
    captured = {}
    monkeypatch.setattr(ai_service, "_get_client", lambda: _client(_FakeStream(captured)))

    async for _ in ai_service.polish_section_stream(
        "skills",
        "Selenium：熟练\nPython：熟练",
        item_context="项目：测试平台 · 技术栈：Selenium；编写自动化用例",
        target_position="测试开发工程师",
    ):
        pass

    system_prompt = captured["messages"][0]["content"]
    user_prompt = captured["messages"][1]["content"]
    assert "按能力域分组" in system_prompt
    assert "通用用途" in system_prompt
    assert "【简历项目 / 经历摘要】" in user_prompt
    assert "测试平台" in user_prompt
    assert "【这段内容的背景】" not in user_prompt


@pytest.mark.asyncio
async def test_summary_prompt_generates_from_resume_context(monkeypatch):
    """个人摘要为空时，用简历项目 / 经历摘要作为事实来源生成。"""
    captured = {}
    monkeypatch.setattr(ai_service, "_get_client", lambda: _client(_FakeStream(captured)))

    async for _ in ai_service.polish_section_stream(
        "summary", "", item_context="经历：A 公司 · 前端；用 React 重构后台", target_position="前端开发工程师",
    ):
        pass

    system_prompt = captured["messages"][0]["content"]
    user_prompt = captured["messages"][1]["content"]
    assert "如果原文为空、只有简历项目 / 经历摘要" in system_prompt
    assert "总字数不超过 180 个汉字" in system_prompt
    assert "不超过 45 个汉字" in system_prompt
    assert "目标方向：岗位名" in system_prompt
    assert "最多 1 个" in system_prompt
    assert "【简历项目 / 经历摘要】" in user_prompt
    assert "未填写" in user_prompt and "不要编造" in user_prompt


@pytest.mark.asyncio
async def test_parse_resume_prompt_keeps_every_detail(monkeypatch):
    """PDF 导入解析要完整保留原文成果 / 数字 / 技术名，不润色、不合并。"""
    captured = {}
    content = json.dumps({"sections": {}})
    monkeypatch.setattr(ai_service, "_get_client", lambda: _client(_FakeCompletion(captured, content)))

    await ai_service.parse_resume_from_text("工作经历：负责订单系统，QPS 从 800 提到 2400。")

    system_prompt = captured["messages"][0]["content"]
    assert "不润色、不翻译" in system_prompt
    assert "不要合并" in system_prompt
    assert "数字" in system_prompt and "技术名" in system_prompt
    assert "只返回 JSON" in system_prompt


@pytest.mark.asyncio
async def test_analyze_jd_prompt_extracts_all_explicit_tech(monkeypatch):
    """JD 分析的技术栈要收全 JD 明确提到的技术，并给优先级与要求等级。"""
    captured = {}
    content = json.dumps({
        "suggested_title": "前端工程师",
        "insights": [{"title": t, "content": "判断 + 依据"} for t in (
            "业务在做什么", "团队缺什么人", "职级与经验要求", "薪资范围暗示的定位", "岗位的真实产出"
        )],
        "tech_stack": [],
        "key_requirements": [],
    })
    monkeypatch.setattr(ai_service, "_get_client", lambda: _client(_FakeCompletion(captured, content)))

    await ai_service.analyze_jd("招聘前端工程师，熟悉 React、TypeScript，了解 Node.js。")

    system_prompt = captured["messages"][0]["content"]
    assert "收全" in system_prompt or "不要遗漏" in system_prompt
    assert "required_level" in system_prompt
    assert "priority" in system_prompt
    assert "JD 未写明" in system_prompt
