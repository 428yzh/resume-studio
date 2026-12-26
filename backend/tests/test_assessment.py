"""TC-ASSESS 系列：技能初测（单元层 12 题）

单元 = 图谱顶层节点（id "1"/"2"…）。初测逐单元出题，服务端把 node_id 盖成
顶层单元 id；单元分只统计**本场**作答，不混历史刷题证据。
"""
import json

import pytest

from app.api.quiz import _alloc_assessment
from app.models.quiz import Question

from .conftest import TEST_USER_ID

pytestmark = pytest.mark.asyncio

# 4 个顶层单元，其中两个带子节点（验证 node_id 仍落在顶层）
GRAPH = [
    {"id": "1", "title": "单元一", "children": [{"id": "1.1", "title": "子一", "children": []}]},
    {"id": "2", "title": "单元二", "children": []},
    {"id": "3", "title": "单元三", "children": [{"id": "3.1", "title": "子三", "children": []}]},
    {"id": "4", "title": "单元四", "children": []},
]

OPTS = [{"key": k, "text": k} for k in "ABCD"]


def _q(typ: str, text: str, answer: str = "A", node_id: str = "1.1"):
    return {
        "type": typ,
        "question_text": text,
        "options": OPTS,
        "correct_answer": answer,
        "node_id": node_id,
    }


def _fake_units(skip=(), calls=None):
    """按 block_context 里的单元标题出题；返回数量严格按 counts。"""
    async def fake(mode, skill_names, jd_context="", counts=None, block_context=""):
        counts = counts or {}
        if calls is not None:
            calls.append({"mode": mode, "counts": counts, "block": block_context})
        if any(t in block_context.splitlines()[0] for t in skip):
            return []
        raw = []
        for typ in ("single_choice", "multi_choice"):
            n = counts.get(typ, 0)
            answer = "A" if typ == "single_choice" else "A,B"
            raw += [_q(typ, f"{block_context.splitlines()[0]} {typ} {i}", answer) for i in range(n)]
        return raw
    return fake


async def _seed_skill(client, monkeypatch):
    skill_id = (await client.post("/api/skills", json={"name": "TC-ASSESS 临时技能", "notes": "测试用"})).json()["id"]

    async def fake_graph(name, notes=""):
        return {"nodes": GRAPH, "degraded": False, "issues": []}

    monkeypatch.setattr("app.api.skills.generate_knowledge_graph", fake_graph)
    await client.post(f"/api/skills/{skill_id}/graph")
    return skill_id


async def _start(client, skill_id):
    resp = await client.post("/api/quiz/assessment", json={"skill_id": skill_id})
    assert resp.status_code == 201, resp.text
    return resp.json()


def _by_unit(detail):
    out = {}
    for q in detail["questions"]:
        out.setdefault(q["node_id"], []).append(q)
    return out


def _answer(q):
    return q["correct_answer"]


async def test_assessment_happy_path(client, monkeypatch):
    """TC-ASSESS-001: 一键建场 —— 4 单元各 3 题（2 单选 + 1 多选），node_id 全是顶层 id"""
    skill_id = await _seed_skill(client, monkeypatch)
    calls = []
    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", _fake_units(calls=calls))
    try:
        started = await _start(client, skill_id)
        assert started["total_questions"] == 12
        assert len(calls) == 4
        assert all(c["mode"] == "assessment" and c["counts"]["essay"] == 0 for c in calls)

        detail = (await client.get(f"/api/quiz/sessions/{started['session_id']}")).json()
        assert detail["mode"] == "assessment"
        assert detail["skill_id"] == skill_id
        assert detail["skill_name"] == "TC-ASSESS 临时技能"
        assert sorted(_by_unit(detail)) == ["1", "2", "3", "4"]
        assert all(len(qs) == 3 for qs in _by_unit(detail).values())
        assert all(q["node_id"] in {"1", "2", "3", "4"} for q in detail["questions"])
        # 未答：单元分 null，题数如实
        assert [(u["id"], u["score"], u["question_count"], u["answered"]) for u in detail["unit_scores"]] == [
            ("1", None, 3, 0), ("2", None, 3, 0), ("3", None, 3, 0), ("4", None, 3, 0),
        ]
    finally:
        await client.delete(f"/api/skills/{skill_id}")


async def test_assessment_all_correct(client, monkeypatch):
    """TC-ASSESS-002: 全对 → 每个单元 100，场次得分 100"""
    skill_id = await _seed_skill(client, monkeypatch)
    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", _fake_units())
    try:
        started = await _start(client, skill_id)
        detail = (await client.get(f"/api/quiz/sessions/{started['session_id']}")).json()
        answers = {str(q["id"]): _answer(q) for q in detail["questions"]}
        resp = await client.post(f"/api/quiz/sessions/{started['session_id']}/submit", json={"answers": answers})
        assert resp.json()["score"] == 100

        detail = (await client.get(f"/api/quiz/sessions/{started['session_id']}")).json()
        assert [u["score"] for u in detail["unit_scores"]] == [100, 100, 100, 100]
        assert all(u["answered"] == 3 for u in detail["unit_scores"])
    finally:
        await client.delete(f"/api/skills/{skill_id}")


async def test_assessment_unit_scores_mixed(client, monkeypatch):
    """TC-ASSESS-003: 单元分 = 本单元题目的平均；场次得分按总题数加权"""
    skill_id = await _seed_skill(client, monkeypatch)
    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", _fake_units())
    try:
        started = await _start(client, skill_id)
        detail = (await client.get(f"/api/quiz/sessions/{started['session_id']}")).json()
        by_unit = _by_unit(detail)
        answers = {}
        for i, q in enumerate(by_unit["1"]):
            answers[str(q["id"])] = _answer(q) if i < 3 else "B"
        for q in by_unit["2"]:
            answers[str(q["id"])] = "B"  # 全错（多选 B 单字母也判错）
        for i, q in enumerate(by_unit["3"]):
            answers[str(q["id"])] = _answer(q) if i == 0 else "B"
        for i, q in enumerate(by_unit["4"]):
            answers[str(q["id"])] = _answer(q) if i < 2 else "B"

        await client.post(f"/api/quiz/sessions/{started['session_id']}/submit", json={"answers": answers})
        detail = (await client.get(f"/api/quiz/sessions/{started['session_id']}")).json()
        assert [u["score"] for u in detail["unit_scores"]] == [100, 0, 33, 67]
        assert detail["score"] == 50
    finally:
        await client.delete(f"/api/skills/{skill_id}")


async def test_assessment_isolated_from_history(client, db_session, monkeypatch):
    """TC-ASSESS-004: 单元分只看本场；历史证据仍在工作台图谱里（口径不同）"""
    skill_id = await _seed_skill(client, monkeypatch)

    # 旧刷题证据：子节点 1.1 答错
    old = Question(
        user_id=TEST_USER_ID,
        type="single_choice", question_text="旧题", options=json.dumps(OPTS),
        correct_answer="A", skill_ids=json.dumps([skill_id]), node_id="1.1",
    )
    db_session.add(old)
    await db_session.commit()
    await db_session.refresh(old)
    sid = (await client.post("/api/quiz/sessions", json={"mode": "practice", "question_ids": [old.id]})).json()["id"]
    await client.post(f"/api/quiz/sessions/{sid}/submit", json={"answers": {str(old.id): "B"}})

    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", _fake_units())
    try:
        started = await _start(client, skill_id)
        detail = (await client.get(f"/api/quiz/sessions/{started['session_id']}")).json()
        answers = {str(q["id"]): _answer(q) for q in detail["questions"]}
        await client.post(f"/api/quiz/sessions/{started['session_id']}/submit", json={"answers": answers})

        # 本场单元分照常出（结果页那条链路自己造 quiz 桶）
        detail = (await client.get(f"/api/quiz/sessions/{started['session_id']}")).json()
        assert detail["unit_scores"][0]["score"] == 100  # 本场只看本场

        # 但**工作台图谱不再吃答题证据**（2026-11-12）：出题入口全下线，
        # 历史答题不能冒充「现在会不会」，图谱只认费曼
        graph = (await client.get(f"/api/skills/{skill_id}/graph")).json()
        assert graph["scores"]["1.1"]["score"] is None
        assert graph["scores"]["1"]["score"] is None
        assert graph["scores"]["1"]["own"] == 0
    finally:
        await client.delete(f"/api/skills/{skill_id}")


async def test_assessment_requires_graph(client, monkeypatch):
    """TC-ASSESS-005: 没图谱 409，不调 AI、不建场次"""
    skill_id = (await client.post("/api/skills", json={"name": "TC-ASSESS 无图谱", "notes": "测试用"})).json()["id"]
    calls = []
    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", _fake_units(calls=calls))
    try:
        resp = await client.post("/api/quiz/assessment", json={"skill_id": skill_id})
        assert resp.status_code == 409
        assert calls == []
        assert (await client.get("/api/quiz/sessions?mode=assessment")).json() == []
    finally:
        await client.delete(f"/api/skills/{skill_id}")


async def test_assessment_skill_404(client):
    """TC-ASSESS-006: 技能不存在 404"""
    resp = await client.post("/api/quiz/assessment", json={"skill_id": 999999})
    assert resp.status_code == 404


async def test_assessment_all_degraded(client, monkeypatch):
    """TC-ASSESS-007: AI 全降级 → 503，且不落库"""
    skill_id = await _seed_skill(client, monkeypatch)

    async def fake(*args, **kwargs):
        return [{
            "type": "single_choice",
            "question_text": "AI 服务未配置，请设置 DEEPSEEK_API_KEY 后重新生成题目",
            "options": [{"key": "A", "text": "a"}, {"key": "B", "text": "b"}],
            "correct_answer": "A",
        }]

    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", fake)
    try:
        resp = await client.post("/api/quiz/assessment", json={"skill_id": skill_id})
        assert resp.status_code == 503
        assert (await client.get("/api/quiz/sessions?mode=assessment")).json() == []
        assert (await client.get(f"/api/questions?skill_id={skill_id}")).json() == []
    finally:
        await client.delete(f"/api/skills/{skill_id}")


async def test_assessment_partial_unit(client, monkeypatch):
    """TC-ASSESS-008: 某单元 0 题 → 照常建场，该单元显示未测"""
    skill_id = await _seed_skill(client, monkeypatch)
    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", _fake_units(skip=("单元三",)))
    try:
        started = await _start(client, skill_id)
        assert started["total_questions"] == 9
        detail = (await client.get(f"/api/quiz/sessions/{started['session_id']}")).json()
        unit3 = next(u for u in detail["unit_scores"] if u["id"] == "3")
        assert unit3 == {"id": "3", "title": "单元三", "score": None, "question_count": 0, "answered": 0}
        assert next(u for u in detail["unit_scores"] if u["id"] == "1")["question_count"] == 3
    finally:
        await client.delete(f"/api/skills/{skill_id}")


async def test_assessment_sanitizes_and_caps(client, monkeypatch):
    """TC-ASSESS-009: 问答题/坏选项/坏答案丢弃，超量裁剪，node_id 盖成单元 id"""
    skill_id = await _seed_skill(client, monkeypatch)

    async def fake(mode, skill_names, jd_context="", counts=None, block_context=""):
        return [
            {"type": "essay", "question_text": "问答", "options": [], "correct_answer": "要点"},
            {"type": "single_choice", "question_text": "坏选项", "options": [], "correct_answer": "A"},
            {"type": "single_choice", "question_text": "坏答案", "options": OPTS, "correct_answer": "Z"},
            *[_q("single_choice", f"合法单选{i}", node_id="1.1") for i in range(4)],
            *[_q("multi_choice", f"合法多选{i}", "A,B", node_id="1.1") for i in range(2)],
        ]

    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", fake)
    try:
        started = await _start(client, skill_id)
        assert started["total_questions"] == 12  # 每单元裁剪到 2 单选 + 1 多选
        detail = (await client.get(f"/api/quiz/sessions/{started['session_id']}")).json()
        assert {q["type"] for q in detail["questions"]} == {"single_choice", "multi_choice"}
        assert all(q["node_id"] in {"1", "2", "3", "4"} for q in detail["questions"])
        assert all("合法" in q["question_text"] for q in detail["questions"])
    finally:
        await client.delete(f"/api/skills/{skill_id}")


async def test_allocation_totals():
    """TC-ASSESS-010: 分配恒为 8 单选 + 4 多选；单元多于 12 时后面的单元为 0"""
    for n in (1, 4, 5, 6):
        alloc = _alloc_assessment(n)
        assert len(alloc) == n
        assert sum(s for s, _ in alloc) == 8
        assert sum(m for _, m in alloc) == 4
    alloc = _alloc_assessment(13)
    assert sum(s for s, _ in alloc) == 8
    assert sum(m for _, m in alloc) == 4
    assert all(s == 0 and m == 0 for s, m in alloc[8:])


async def test_assessment_partial_answers(client, monkeypatch):
    """TC-ASSESS-011: 部分作答 → 只算已答；未答单元 null；非 assessment 无单元分"""
    skill_id = await _seed_skill(client, monkeypatch)
    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", _fake_units())
    try:
        started = await _start(client, skill_id)
        sid = started["session_id"]
        detail = (await client.get(f"/api/quiz/sessions/{sid}")).json()
        by_unit = _by_unit(detail)
        answers = {str(q["id"]): _answer(q) for q in by_unit["1"]}
        answers[str(by_unit["2"][0]["id"])] = "B"  # 单元二只答 1 题且答错
        await client.post(f"/api/quiz/sessions/{sid}/submit", json={"answers": answers})

        detail = (await client.get(f"/api/quiz/sessions/{sid}")).json()
        assert [(u["id"], u["score"], u["answered"]) for u in detail["unit_scores"]] == [
            ("1", 100, 3), ("2", 0, 1), ("3", None, 0), ("4", None, 0),
        ]
        assert detail["score"] == 25  # 3 对 / 12 题

        # 同一道题放进普通场次：不是初测，不出单元分
        qid = detail["questions"][0]["id"]
        practice = (await client.post("/api/quiz/sessions", json={"mode": "practice", "question_ids": [qid]})).json()
        assert (await client.get(f"/api/quiz/sessions/{practice['id']}")).json()["unit_scores"] is None
    finally:
        await client.delete(f"/api/skills/{skill_id}")


async def test_assessment_after_skill_deleted(client, monkeypatch):
    """TC-ASSESS-012: 删技能后历史场次仍可看，单元分与回工作台不可用"""
    skill_id = await _seed_skill(client, monkeypatch)
    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", _fake_units())
    started = await _start(client, skill_id)
    await client.delete(f"/api/skills/{skill_id}")

    resp = await client.get(f"/api/quiz/sessions/{started['session_id']}")
    assert resp.status_code == 200
    detail = resp.json()
    assert detail["skill_id"] is None
    assert detail["skill_name"] is None
    assert detail["unit_scores"] is None
    assert len(detail["questions"]) == 12
