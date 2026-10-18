"""TC-MI 系列：模拟面试 6 个端点（COV-2）

AI 函数全部 monkeypatch 掉 —— 这里测的是端点编排：会话落库、SSE 事件顺序、
降级兜底、级联删除，不测 prompt 质量。
"""
import json

import pytest
from sqlalchemy import func, select

from app.models.jd_analysis import JDAnalysis
from app.models.mock_interview import MockInterviewMessage

from .conftest import TEST_USER_ID

pytestmark = pytest.mark.asyncio

MP = "app.api.mock_interview"


def _sse_events(text: str) -> list[dict]:
    return [json.loads(line[6:]) for line in text.splitlines() if line.startswith("data: ")]


def _fake_stream(*chunks: dict):
    async def gen(*args, **kwargs):
        for c in chunks:
            yield json.dumps(c, ensure_ascii=False)
    return gen


def _fake_feedback(score: int):
    async def gen(position, company, history):
        return {
            "summary_score": score,
            "strengths": ["表达清楚"],
            "weaknesses": ["深度不足"],
            "suggestions": ["多练系统设计"],
        }
    return gen


async def _start_simple(client, monkeypatch, **payload):
    monkeypatch.setattr(MP + ".mock_interview_stream", _fake_stream({"content": "请介绍一下你自己"}))
    resp = await client.post("/api/mock-interview/start", json=payload)
    assert resp.status_code == 201
    return resp.json()


async def test_start_creates_session_and_saves_opening(client, monkeypatch):
    """TC-MI-001: 创建面试 201，开场白由 AI 流式拼接后落库"""
    seen = {}

    async def fake_stream(position, company, history, jd_context, **kwargs):
        seen.update(position=position, company=company, history=history)
        yield json.dumps({"content": "请介绍"})
        yield json.dumps({"content": "一下你自己"})

    monkeypatch.setattr(MP + ".mock_interview_stream", fake_stream)
    resp = await client.post(
        "/api/mock-interview/start",
        json={"position": "后端工程师", "company": "ACME"},
    )

    assert resp.status_code == 201
    body = resp.json()
    assert body["status"] == "in_progress"
    assert body["position"] == "后端工程师"
    assert len(body["messages"]) == 1
    assert body["messages"][0]["question_type"] == "opening"
    assert body["messages"][0]["content"] == "请介绍一下你自己"
    assert seen["position"] == "后端工程师"
    assert seen["history"] == []


async def test_start_with_jd_fills_position_and_context(client, db_session, monkeypatch):
    """TC-MI-002: 关联 JD 时补全岗位/公司，并把技术栈拼进 AI 语境"""
    jd = JDAnalysis(
        user_id=TEST_USER_ID,
        company="某公司",
        position="全栈工程师",
        jd_text="招人",
        tech_stack=json.dumps([{"name": "React"}, {"name": "FastAPI"}]),
        analysis_result=json.dumps({"key_requirements": ["三年经验"], "role_summary": "做产品"}),
    )
    db_session.add(jd)
    await db_session.commit()
    await db_session.refresh(jd)

    seen = {}

    async def fake_stream(position, company, history, jd_context, **kwargs):
        seen.update(position=position, company=company, jd_context=jd_context)
        yield json.dumps({"content": "你好"})

    monkeypatch.setattr(MP + ".mock_interview_stream", fake_stream)
    resp = await client.post(
        "/api/mock-interview/start",
        json={"jd_analysis_id": jd.id, "interview_type": "algorithm"},
    )

    assert resp.status_code == 201
    body = resp.json()
    assert body["position"] == "全栈工程师"
    assert body["company"] == "某公司"
    assert body["interview_type"] == "algorithm"
    assert "React" in seen["jd_context"] and "三年经验" in seen["jd_context"]


async def test_start_ai_failure_uses_fallback_opening(client, monkeypatch):
    """TC-MI-003: AI 异常/空输出时仍返回 201，开场白用兜底文案"""
    async def broken_stream(*args, **kwargs):
        raise RuntimeError("AI 挂了")
        yield  # pragma: no cover

    monkeypatch.setattr(MP + ".mock_interview_stream", broken_stream)
    resp = await client.post("/api/mock-interview/start", json={"position": "前端"})

    assert resp.status_code == 201
    body = resp.json()
    assert "前端" in body["messages"][0]["content"]


async def test_answer_validation(client, monkeypatch):
    """TC-MI-004: 不存在 404 / 已结束 400 / 空回答 400"""
    monkeypatch.setattr(MP + ".generate_interview_feedback", _fake_feedback(70))
    sid = (await _start_simple(client, monkeypatch))["id"]

    assert (await client.post("/api/mock-interview/999999/answer", json={"content": "x"})).status_code == 404
    assert (await client.post(f"/api/mock-interview/{sid}/answer", json={"content": "   "})).status_code == 400

    await client.post(f"/api/mock-interview/{sid}/end")
    resp = await client.post(f"/api/mock-interview/{sid}/answer", json={"content": "x"})
    assert resp.status_code == 400


async def test_answer_sse_events_and_persistence(client, db_session, monkeypatch):
    """TC-MI-005: SSE 依次发 evaluation → difficulty_change → response×N → done，
    用户消息带评分 metadata、AI 回复落库、难度调整写回会话"""
    sid = (await _start_simple(client, monkeypatch))["id"]

    async def fake_eval(question, answer, position):
        return {"score": 8, "feedback": "答得不错", "strengths": ["清晰"], "weaknesses": []}

    async def fake_difficulty(messages, old):
        return "senior"

    monkeypatch.setattr(MP + ".evaluate_mock_answer", fake_eval)
    monkeypatch.setattr(MP + "._determine_difficulty", fake_difficulty)
    monkeypatch.setattr(MP + ".mock_interview_stream", _fake_stream({"content": "下一个"}, {"content": "问题?", "done": True}))

    resp = await client.post(f"/api/mock-interview/{sid}/answer", json={"content": "我是这样做的"})
    events = _sse_events(resp.text)

    assert [e["type"] for e in events] == ["evaluation", "difficulty_change", "response", "response", "done"]
    assert events[0]["score"] == 8
    assert events[1]["from"] == "mid" and events[1]["to"] == "senior"
    assert events[2]["content"] + events[3]["content"] == "下一个问题?"

    detail = (await client.get(f"/api/mock-interview/{sid}")).json()
    assert detail["difficulty_level"] == "senior"
    roles = [m["role"] for m in detail["messages"]]
    assert roles == ["ai", "user", "ai"]
    assert detail["messages"][1]["metadata_json"]["score"] == 8
    assert detail["messages"][2]["content"] == "下一个问题?"


async def test_answer_degrades_when_ai_fails(client, monkeypatch):
    """TC-MI-006: 评估失败按 5 分兜底；流式失败发兜底回复，流程不中断"""
    sid = (await _start_simple(client, monkeypatch))["id"]

    async def broken(*args, **kwargs):
        raise RuntimeError("AI 挂了")

    async def broken_stream(*args, **kwargs):
        raise RuntimeError("AI 挂了")
        yield  # pragma: no cover

    monkeypatch.setattr(MP + ".evaluate_mock_answer", broken)
    monkeypatch.setattr(MP + "._determine_difficulty", broken)
    monkeypatch.setattr(MP + ".mock_interview_stream", broken_stream)

    resp = await client.post(f"/api/mock-interview/{sid}/answer", json={"content": "回答"})
    events = _sse_events(resp.text)

    assert events[0]["type"] == "evaluation" and events[0]["score"] == 5
    assert events[-1]["type"] == "done"
    assert any(e["type"] == "response" and "挑战" in e["content"] for e in events)


async def test_list_and_status_filter(client, monkeypatch):
    """TC-MI-007: 列表按消息数算题目轮次（msg_count//2），?status= 过滤生效"""
    monkeypatch.setattr(MP + ".generate_interview_feedback", _fake_feedback(70))
    done_id = (await _start_simple(client, monkeypatch))["id"]
    open_id = (await _start_simple(client, monkeypatch))["id"]
    await client.post(f"/api/mock-interview/{done_id}/end")

    all_items = {i["id"]: i for i in (await client.get("/api/mock-interview/list")).json()}
    assert all_items[done_id]["status"] == "completed"
    # 开场(ai) + closing(ai) = 2 条消息 → //2 = 1 轮
    assert all_items[done_id]["total_questions"] == 1
    assert all_items[open_id]["total_questions"] == 0

    completed = {i["id"] for i in (await client.get("/api/mock-interview/list?status=completed")).json()}
    assert completed == {done_id}


async def test_get_detail_404(client):
    """TC-MI-008: 不存在的面试详情返回 404"""
    assert (await client.get("/api/mock-interview/999999")).status_code == 404


async def test_delete_cascades_messages(client, db_session, monkeypatch):
    """TC-MI-009: 删除面试返回 ok，消息级联删除"""
    sid = (await _start_simple(client, monkeypatch))["id"]

    async def count_msgs():
        result = await db_session.execute(
            select(func.count()).select_from(MockInterviewMessage).where(MockInterviewMessage.interview_id == sid)
        )
        return result.scalar_one()

    assert await count_msgs() == 1
    resp = await client.delete(f"/api/mock-interview/{sid}")
    assert resp.status_code == 200
    assert resp.json() == {"ok": True}
    assert (await client.get(f"/api/mock-interview/{sid}")).status_code == 404
    assert await count_msgs() == 0
    assert (await client.delete(f"/api/mock-interview/{sid}")).status_code == 404


async def test_end_generates_feedback_and_completes(client, monkeypatch):
    """TC-MI-010: 结束面试生成综合评价 + closing 消息，重复结束 400，不存在 404"""
    monkeypatch.setattr(MP + ".generate_interview_feedback", _fake_feedback(85))
    sid = (await _start_simple(client, monkeypatch))["id"]

    resp = await client.post(f"/api/mock-interview/{sid}/end")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "completed"
    assert body["summary_score"] == 85
    assert body["overall_feedback"]["strengths"] == ["表达清楚"]
    closing = body["messages"][-1]
    assert closing["question_type"] == "closing"
    assert "85/100" in closing["content"]
    assert "表达清楚" in closing["content"]

    assert (await client.post(f"/api/mock-interview/{sid}/end")).status_code == 400
    assert (await client.post("/api/mock-interview/999999/end")).status_code == 404
