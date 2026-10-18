"""TC-AI：/api/ai 润色与康奈尔提示端点（COV-3）

AI 服务 monkeypatch，只测端点契约：参数透传、返回形状、失败转 500、SSE 错误事件。
"""
import json

import pytest

pytestmark = pytest.mark.asyncio

MP = "app.api.ai"


async def test_polish_success(client, monkeypatch):
    """TC-AI-001: 全文润色返回 {result}，参数原样传给服务层"""
    seen = {}

    async def fake(section_title, content, target_position):
        seen.update(section_title=section_title, content=content, target_position=target_position)
        return "润色后的内容"

    monkeypatch.setattr(MP + ".polish_resume", fake)
    resp = await client.post(
        "/api/ai/polish",
        json={"section_title": "工作经历", "content": "写了点代码", "target_position": "后端"},
    )

    assert resp.status_code == 200
    assert resp.json() == {"result": "润色后的内容"}
    assert seen == {"section_title": "工作经历", "content": "写了点代码", "target_position": "后端"}


async def test_polish_failure_returns_500(client, monkeypatch):
    """TC-AI-002: 服务层异常 → 500，detail 带前缀"""
    async def broken(*args, **kwargs):
        raise RuntimeError("API key 无效")

    monkeypatch.setattr(MP + ".polish_resume", broken)
    resp = await client.post("/api/ai/polish", json={"section_title": "t", "content": "c"})

    assert resp.status_code == 500
    assert "AI 润色失败" in resp.json()["detail"]
    assert "API key 无效" in resp.json()["detail"]


async def test_polish_stream_forwards_chunks(client, monkeypatch):
    """TC-AI-003: 流式润色把服务层 chunk 包成 data: 事件逐条下发"""
    async def fake_stream(section_title, content, target_position):
        yield json.dumps({"content": "你", "done": False}, ensure_ascii=False)
        yield json.dumps({"content": "好", "done": True}, ensure_ascii=False)

    monkeypatch.setattr(MP + ".polish_resume_stream", fake_stream)
    resp = await client.post("/api/ai/polish/stream", json={"section_title": "t", "content": "c"})

    assert resp.status_code == 200
    events = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: ")]
    assert events == [{"content": "你", "done": False}, {"content": "好", "done": True}]


async def test_polish_stream_error_event(client, monkeypatch):
    """TC-AI-004: 流式润色异常不中断连接，发一条带 error/done 的事件"""
    async def broken_stream(*args, **kwargs):
        raise RuntimeError("超时")
        yield  # pragma: no cover

    monkeypatch.setattr(MP + ".polish_resume_stream", broken_stream)
    resp = await client.post("/api/ai/polish/stream", json={"section_title": "t", "content": "c"})

    assert resp.status_code == 200
    events = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: ")]
    assert len(events) == 1
    assert events[0]["done"] is True
    assert events[0]["content"] == ""
    assert "AI 润色失败" in events[0]["error"]


async def test_cornell_prompts_success(client, monkeypatch):
    """TC-AI-005: 康奈尔提示返回服务层结果，参数透传"""
    seen = {}

    async def fake(skill_name, step_title, topics, required_level):
        seen.update(skill_name=skill_name, step_title=step_title, topics=topics, required_level=required_level)
        return {"cue": ["线索1"], "summary_hint": "总结提示"}

    monkeypatch.setattr(MP + ".generate_cornell_prompts", fake)
    resp = await client.post(
        "/api/ai/cornell-prompts",
        json={"skill_name": "React", "step_title": "Hooks", "topics": ["useEffect"], "required_level": "掌握"},
    )

    assert resp.status_code == 200
    assert resp.json() == {"cue": ["线索1"], "summary_hint": "总结提示"}
    assert seen["skill_name"] == "React" and seen["required_level"] == "掌握"


async def test_cornell_prompts_failure_returns_500(client, monkeypatch):
    """TC-AI-006: 服务层异常 → 500"""
    async def broken(*args, **kwargs):
        raise RuntimeError("模型不可用")

    monkeypatch.setattr(MP + ".generate_cornell_prompts", broken)
    resp = await client.post("/api/ai/cornell-prompts", json={"skill_name": "React"})

    assert resp.status_code == 500
    assert "模型不可用" in resp.json()["detail"]
