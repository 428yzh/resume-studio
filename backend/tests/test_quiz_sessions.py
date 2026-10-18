"""TC-SESSION 系列：答题场次 CRUD（COV-1 / GAP-1）

session create/list/detail 此前只有 TC-SCORE 系列顺带覆盖，且没有删除入口。
删除要连带清掉 quiz_answers（FK ON DELETE CASCADE，测试库同样开 PRAGMA foreign_keys=ON）。
"""
import json

import pytest
from sqlalchemy import func, select

from app.models.quiz import Question, QuizAnswer

from .conftest import TEST_USER_ID

pytestmark = pytest.mark.asyncio


async def _seed_question(db_session, text="TC-SESSION 题目", answer="A"):
    q = Question(
        user_id=TEST_USER_ID,
        type="single_choice",
        question_text=text,
        options=json.dumps([{"key": "A", "text": "对"}, {"key": "B", "text": "错"}]),
        correct_answer=answer,
        skill_ids="[]",
    )
    db_session.add(q)
    await db_session.commit()
    await db_session.refresh(q)
    return q


async def _answer_count(db_session, session_id):
    result = await db_session.execute(
        select(func.count()).select_from(QuizAnswer).where(QuizAnswer.session_id == session_id)
    )
    return result.scalar_one()


async def test_create_session(client, db_session):
    """TC-SESSION-001: 创建场次返回 201，题量与状态正确"""
    q = await _seed_question(db_session)
    resp = await client.post("/api/quiz/sessions", json={"mode": "practice", "question_ids": [q.id]})

    assert resp.status_code == 201
    body = resp.json()
    assert body["mode"] == "practice"
    assert body["question_ids"] == [q.id]
    assert body["total_questions"] == 1
    assert body["status"] == "in_progress"
    assert body["score"] == 0


async def test_list_sessions_and_filters(client, db_session):
    """TC-SESSION-002: 列表返回全部场次，?mode= / ?status= 各自生效"""
    q = await _seed_question(db_session)
    practice = (await client.post("/api/quiz/sessions", json={"mode": "practice", "question_ids": [q.id]})).json()
    exam = (await client.post("/api/quiz/sessions", json={"mode": "exam", "question_ids": [q.id]})).json()
    await client.post(f"/api/quiz/sessions/{practice['id']}/submit", json={"answers": {str(q.id): "A"}})

    all_ids = {s["id"] for s in (await client.get("/api/quiz/sessions")).json()}
    assert {practice["id"], exam["id"]} <= all_ids

    exam_ids = {s["id"] for s in (await client.get("/api/quiz/sessions?mode=exam")).json()}
    assert exam["id"] in exam_ids and practice["id"] not in exam_ids

    completed_ids = {s["id"] for s in (await client.get("/api/quiz/sessions?status=completed")).json()}
    assert practice["id"] in completed_ids and exam["id"] not in completed_ids


async def test_get_session_detail(client, db_session):
    """TC-SESSION-003: 详情带题目与作答；交卷后能读到判分结果"""
    q = await _seed_question(db_session)
    sid = (await client.post("/api/quiz/sessions", json={"mode": "practice", "question_ids": [q.id]})).json()["id"]

    detail = (await client.get(f"/api/quiz/sessions/{sid}")).json()
    assert [item["id"] for item in detail["questions"]] == [q.id]
    assert detail["answers"] == []

    await client.post(f"/api/quiz/sessions/{sid}/submit", json={"answers": {str(q.id): "A"}})
    detail = (await client.get(f"/api/quiz/sessions/{sid}")).json()
    assert detail["status"] == "completed"
    assert detail["correct_count"] == 1
    assert len(detail["answers"]) == 1
    assert detail["answers"][0]["is_correct"] is True


async def test_get_session_404(client):
    """TC-SESSION-004: 不存在的场次返回 404"""
    resp = await client.get("/api/quiz/sessions/999999")
    assert resp.status_code == 404


async def test_delete_session_cascades_answers(client, db_session):
    """TC-SESSION-005: 删除场次返回 204，作答记录一并级联删除"""
    q = await _seed_question(db_session)
    sid = (await client.post("/api/quiz/sessions", json={"mode": "practice", "question_ids": [q.id]})).json()["id"]
    await client.post(f"/api/quiz/sessions/{sid}/submit", json={"answers": {str(q.id): "A"}})
    assert await _answer_count(db_session, sid) == 1

    resp = await client.delete(f"/api/quiz/sessions/{sid}")
    assert resp.status_code == 204
    assert (await client.get(f"/api/quiz/sessions/{sid}")).status_code == 404
    assert await _answer_count(db_session, sid) == 0


async def test_delete_session_404(client):
    """TC-SESSION-006: 删除不存在的场次返回 404"""
    resp = await client.delete("/api/quiz/sessions/999999")
    assert resp.status_code == 404
