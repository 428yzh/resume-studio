"""TC-AI：/api/ai 区块润色与康奈尔提示端点（COV-3）

AI 服务 monkeypatch，只测端点契约：参数透传、JD 语境、SSE 错误事件、归属校验。
"""
import json

import pytest

from app.models.jd_analysis import JDAnalysis

pytestmark = pytest.mark.asyncio

MP = "app.api.ai"


async def test_polish_section_stream_forwards_chunks(client, monkeypatch):
    """TC-AI-001: 区块润色把参数原样传给服务层，chunk 逐条下发"""
    seen = {}

    async def fake_stream(section_key, content, item_context, target_position, target_company, jd_context):
        seen.update(
            section_key=section_key, content=content, item_context=item_context,
            target_position=target_position, target_company=target_company,
            jd_context=jd_context,
        )
        yield json.dumps({"content": "你", "done": False}, ensure_ascii=False)
        yield json.dumps({"content": "好", "done": True}, ensure_ascii=False)

    monkeypatch.setattr(MP + ".polish_section_stream", fake_stream)
    resp = await client.post("/api/ai/polish/stream", json={
        "section_key": "experience",
        "content": "写了点代码",
        "item_context": "公司：A",
        "target_position": "后端",
        "target_company": "B",
    })

    assert resp.status_code == 200
    events = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: ")]
    assert events == [{"content": "你", "done": False}, {"content": "好", "done": True}]
    assert seen["section_key"] == "experience" and seen["content"] == "写了点代码"
    assert seen["item_context"] == "公司：A" and seen["target_position"] == "后端"
    assert seen["jd_context"] == ""


async def test_polish_section_stream_error_event(client, monkeypatch):
    """TC-AI-002: 流式润色异常不中断连接，发一条带 error/done 的事件"""
    async def broken_stream(*args, **kwargs):
        raise RuntimeError("超时")
        yield  # pragma: no cover

    monkeypatch.setattr(MP + ".polish_section_stream", broken_stream)
    resp = await client.post(
        "/api/ai/polish/stream", json={"section_key": "summary", "content": "c"},
    )

    assert resp.status_code == 200
    events = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: ")]
    assert len(events) == 1
    assert events[0]["done"] is True
    assert events[0]["content"] == ""
    assert "AI 润色失败" in events[0]["error"]


async def test_polish_section_rejects_unknown_key(client):
    """TC-AI-003: 只允许摘要 / 经历 / 项目 / 技能四种区块"""
    resp = await client.post(
        "/api/ai/polish/stream", json={"section_key": "education", "content": "某大学"},
    )
    assert resp.status_code == 422


async def test_polish_section_accepts_skills_key(client, monkeypatch):
    """TC-AI-010: 技能区块被接受，清单文本原样透传给服务层"""
    seen = {}

    async def fake_stream(section_key, content, item_context, target_position, target_company, jd_context):
        seen.update(section_key=section_key, content=content)
        yield json.dumps({"content": "精通 React", "done": True}, ensure_ascii=False)

    monkeypatch.setattr(MP + ".polish_section_stream", fake_stream)
    resp = await client.post("/api/ai/polish/stream", json={
        "section_key": "skills",
        "content": "React：专家\nTypeScript：精通",
    })
    assert resp.status_code == 200
    assert seen["section_key"] == "skills"
    assert seen["content"] == "React：专家\nTypeScript：精通"


async def test_polish_summary_empty_content_with_context(client, monkeypatch):
    """TC-AI-011: 个人摘要允许空原文 + 简历项目/经历摘要（AI 生成摘要）"""
    seen = {}

    async def fake_stream(section_key, content, item_context, target_position, target_company, jd_context):
        seen.update(section_key=section_key, content=content, item_context=item_context)
        yield json.dumps({"content": "5 年后端经验", "done": True}, ensure_ascii=False)

    monkeypatch.setattr(MP + ".polish_section_stream", fake_stream)
    resp = await client.post("/api/ai/polish/stream", json={
        "section_key": "summary",
        "content": "",
        "item_context": "经历：A 公司 · 后端；QPS 提升",
        "target_position": "后端开发工程师",
    })
    assert resp.status_code == 200
    assert seen == {
        "section_key": "summary",
        "content": "",
        "item_context": "经历：A 公司 · 后端；QPS 提升",
    }


async def test_polish_section_rejects_empty_content(client):
    """TC-AI-004: 空内容不调 AI"""
    resp = await client.post(
        "/api/ai/polish/stream", json={"section_key": "summary", "content": "   "},
    )
    assert resp.status_code == 422


async def test_polish_section_uses_jd_context(client, db_session, monkeypatch):
    """TC-AI-005: 带 jd_analysis_id 时从结构化结果拼 JD 语境"""
    jd = JDAnalysis(
        user_id=1, company="字节跳动", position="前端工程师", jd_text="熟悉 React",
        tech_stack=json.dumps([{"name": "React"}, {"name": "TypeScript"}], ensure_ascii=False),
        analysis_result=json.dumps({"key_requirements": ["3 年以上前端经验"]}, ensure_ascii=False),
    )
    db_session.add(jd)
    await db_session.commit()
    await db_session.refresh(jd)

    seen = {}

    async def fake_stream(section_key, content, item_context, target_position, target_company, jd_context):
        seen["jd_context"] = jd_context
        yield json.dumps({"content": "", "done": True})

    monkeypatch.setattr(MP + ".polish_section_stream", fake_stream)
    resp = await client.post("/api/ai/polish/stream", json={
        "section_key": "summary", "content": "5 年前端", "jd_analysis_id": jd.id,
    })

    assert resp.status_code == 200
    assert "React" in seen["jd_context"] and "3 年以上前端经验" in seen["jd_context"]


async def test_polish_section_rejects_other_users_jd(client, db_session):
    """TC-AI-006: 别人的 JD 不能拿来润色（404 不泄露存在性）"""
    jd = JDAnalysis(user_id=999, jd_text="别人的 JD")
    db_session.add(jd)
    await db_session.commit()
    await db_session.refresh(jd)

    resp = await client.post("/api/ai/polish/stream", json={
        "section_key": "summary", "content": "5 年前端", "jd_analysis_id": jd.id,
    })
    assert resp.status_code == 404


async def test_cornell_prompts_success(client, monkeypatch):
    """TC-AI-005: 康奈尔提示返回服务层结果，参数透传（不再传掌握程度）"""
    seen = {}

    async def fake(skill_name, step_title, topics):
        seen.update(skill_name=skill_name, step_title=step_title, topics=topics)
        return {"cue": ["线索1"], "summary_hint": "总结提示"}

    monkeypatch.setattr(MP + ".generate_cornell_prompts", fake)
    resp = await client.post(
        "/api/ai/cornell-prompts",
        json={"skill_name": "React", "step_title": "Hooks", "topics": ["useEffect"]},
    )

    assert resp.status_code == 200
    assert resp.json() == {"cue": ["线索1"], "summary_hint": "总结提示"}
    assert seen["skill_name"] == "React" and seen["topics"] == ["useEffect"]


async def test_cornell_prompts_fixed_five_dimensions(monkeypatch):
    """TC-AI-010: 线索从五维角度出 3-4 题（不要求一一对应）、限定学习步骤范围、
    不区分掌握程度；模型多吐的题截到 4 条"""
    from app.services import ai_service

    seen = {}

    class FakeCompletions:
        async def create(self, **kwargs):
            seen.update(kwargs)
            msg = type("M", (), {"content": json.dumps(
                {"questions": ["q1", "q2", "q3", "q4", "q5", "q6"]}
            )})()
            return type("R", (), {"choices": [type("C", (), {"message": msg})()]})()

    class FakeClient:
        chat = type("Chat", (), {"completions": FakeCompletions()})()

    monkeypatch.setattr(ai_service, "_get_client", lambda: FakeClient())
    result = await ai_service.generate_cornell_prompts("React", "Hooks", ["useEffect"])

    assert result["questions"] == ["q1", "q2", "q3", "q4"]
    prompt = seen["messages"][0]["content"]
    for dim in ("核心概念", "边界条件", "因果关系", "操作判断", "常见误区"):
        assert dim in prompt
    assert "掌握程度" not in prompt


async def test_cornell_prompts_failure_returns_500(client, monkeypatch):
    """TC-AI-006: 服务层异常 → 500"""
    async def broken(*args, **kwargs):
        raise RuntimeError("模型不可用")

    monkeypatch.setattr(MP + ".generate_cornell_prompts", broken)
    resp = await client.post("/api/ai/cornell-prompts", json={"skill_name": "React"})

    assert resp.status_code == 500
    assert "模型不可用" in resp.json()["detail"]


async def test_recommend_resources_success(client, monkeypatch):
    """TC-AI-008: 资源推荐独立端点，参数透传，返回可直接追加的 markdown 块"""
    seen = {}

    async def fake(skill_name, step_title, topic):
        seen.update(skill_name=skill_name, step_title=step_title, topic=topic)
        return "\n\n---\n\n## 参考资源\n\n- [文章](https://example.com/a)"

    monkeypatch.setattr(MP + ".recommend_resources", fake)
    resp = await client.post("/api/ai/recommend-resources", json={
        "skill_name": "React", "step_title": "Hooks", "topic": "useEffect",
    })

    assert resp.status_code == 200
    assert resp.json()["resources"].startswith("\n\n---\n\n## 参考资源\n\n")
    assert seen == {"skill_name": "React", "step_title": "Hooks", "topic": "useEffect"}


async def test_recommend_resources_service_failure_returns_500(client, monkeypatch):
    """TC-AI-009: 意外异常 → 500（正常失败在服务层已吞成空串）"""
    async def broken(*args, **kwargs):
        raise RuntimeError("意外错误")

    monkeypatch.setattr(MP + ".recommend_resources", broken)
    resp = await client.post("/api/ai/recommend-resources", json={"skill_name": "React"})

    assert resp.status_code == 500
    assert "意外错误" in resp.json()["detail"]
