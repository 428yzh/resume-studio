"""TC-USER 系列：多用户数据隔离 + 首用户接管存量数据。"""
import json

import pytest
from sqlalchemy import select

from app.models.feynman import FeynmanTopic
from app.models.jd_analysis import JDAnalysis
from app.models.job import Job
from app.models.quiz import Question, QuizAnswer, QuizSession
from app.models.resume import Resume
from app.models.skill import Skill

pytestmark = pytest.mark.asyncio

PASSWORD = "correct-horse-battery"
GRAPH = {
    "nodes": [
        {"id": "1", "title": "单元一", "children": []},
        {"id": "2", "title": "单元二", "children": []},
    ]
}


async def _signup(client_factory, email):
    client = client_factory()
    resp = await client.post("/api/auth/register", json={
        "email": email, "password": PASSWORD, "invite_code": "test-invite",
    })
    assert resp.status_code == 201, resp.text
    return client, resp.json()["id"]


async def _two_users(client_factory):
    return await _signup(client_factory, "a@example.com"), await _signup(
        client_factory, "b@example.com"
    )


# ─── 首用户接管存量数据 ───────────────────────────────────────

def _legacy_rows() -> list:
    return [
        Resume(title="存量简历", template_id=1, sections="{}"),
        JDAnalysis(jd_text="存量 JD"),
        Skill(name="存量技能"),
        Job(title="存量岗位"),
        Question(type="single_choice", question_text="存量题"),
        QuizSession(mode="practice", question_ids="[]"),
        FeynmanTopic(name="存量房间"),
    ]


async def test_first_user_claims_legacy_rows(client_factory, db_session):
    """TC-USER-001: 第一个注册用户接管 7 张表的 user_id IS NULL 行"""
    legacy = _legacy_rows()
    db_session.add_all(legacy)
    await db_session.commit()

    _, uid = await _signup(client_factory, "owner@example.com")

    for row in legacy:
        await db_session.refresh(row)
        assert row.user_id == uid, type(row).__name__


async def test_second_user_does_not_claim(client_factory, db_session):
    """TC-USER-002: 只有第一个用户接管；之后新出现的 NULL 行保持 NULL"""
    await _signup(client_factory, "first@example.com")

    late = Skill(name="后来的无主技能")
    db_session.add(late)
    await db_session.commit()

    _, uid2 = await _signup(client_factory, "second@example.com")
    await db_session.refresh(late)
    assert late.user_id is None
    assert uid2 != 1


# ─── 简历 ─────────────────────────────────────────────────────

async def test_resume_isolation(client_factory):
    """TC-USER-003: 列表不可见，按 id 读写删全部 404"""
    (a, _), (b, _) = await _two_users(client_factory)
    created = await a.post("/api/resumes", json={"title": "A 的简历", "template_id": 1})
    rid = created.json()["id"]

    assert (await b.get("/api/resumes")).json() == []
    assert (await b.get(f"/api/resumes/{rid}")).status_code == 404
    assert (await b.put(f"/api/resumes/{rid}", json={"title": "偷改"})).status_code == 404
    assert (await b.delete(f"/api/resumes/{rid}")).status_code == 404
    assert (await a.get(f"/api/resumes/{rid}")).status_code == 200


# ─── JD ───────────────────────────────────────────────────────

async def _fake_analyze(text):
    return {}


async def test_jd_isolation(client_factory, db_session, monkeypatch):
    """TC-USER-004: JD 分析列表/详情/删除/按 URL 查询都按用户隔离"""
    monkeypatch.setattr("app.api.jd_analysis.analyze_jd", _fake_analyze)
    (a, _), (b, _) = await _two_users(client_factory)

    jd = (await a.post("/api/jd/analyze", json={
        "jd_text": "招前端", "job_url": "https://www.zhipin.com/job/9",
    })).json()

    assert (await b.get("/api/jd/analyses")).json() == []
    assert (await b.get(f"/api/jd/analyses/{jd['id']}")).status_code == 404
    assert (await b.delete(f"/api/jd/analyses/{jd['id']}")).status_code == 404
    assert (await b.get(
        "/api/jd/by-url", params={"url": "https://www.zhipin.com/job/9"}
    )).status_code == 404


async def test_jd_resume_id_must_be_owned(client_factory, monkeypatch):
    """TC-USER-005: 给 JD 关联别人的简历 → 404"""
    monkeypatch.setattr("app.api.jd_analysis.analyze_jd", _fake_analyze)
    (a, _), (b, _) = await _two_users(client_factory)
    rid = (await a.post("/api/resumes", json={"title": "A 的简历"})).json()["id"]

    resp = await b.post("/api/jd/analyze", json={"jd_text": "招前端", "resume_id": rid})
    assert resp.status_code == 404


# ─── 技能库 ───────────────────────────────────────────────────

async def test_skill_same_name_allowed_across_users(client_factory):
    """TC-USER-006: 同名技能两人可各自创建（查重只在本人的库里）"""
    (a, _), (b, _) = await _two_users(client_factory)
    body = {"name": "React", "category": "前端", "notes": "用于前端开发"}

    assert (await a.post("/api/skills", json=body)).status_code == 201
    assert (await a.post("/api/skills", json=body)).status_code == 409
    assert (await b.post("/api/skills", json=body)).status_code == 201


async def test_skill_child_routes_require_ownership(client_factory):
    """TC-USER-007: 所有 {skill_id} 子路由先校验归属（别人的技能 404）"""
    (a, _), (b, _) = await _two_users(client_factory)
    sid = (await a.post("/api/skills", json={"name": "Go", "notes": "后端语言"})).json()["id"]

    assert (await b.get(f"/api/skills/{sid}/resources")).status_code == 404
    assert (await b.post(
        f"/api/skills/{sid}/resources", json={"title": "x"}
    )).status_code == 404
    assert (await b.get(f"/api/skills/{sid}/notes")).status_code == 404
    assert (await b.put(
        f"/api/skills/{sid}/notes", json={"unit_key": "1", "cornell": "{}"}
    )).status_code == 404
    assert (await b.post(
        f"/api/skills/{sid}/notes/chat", json={"unit_key": "1", "messages": []}
    )).status_code == 404
    assert (await b.get(f"/api/skills/{sid}/graph")).status_code == 404
    assert (await b.post(f"/api/skills/{sid}/graph")).status_code == 404
    assert (await b.get(f"/api/skills/{sid}/learning-plan")).status_code == 404
    assert (await b.post(
        f"/api/skills/{sid}/learning-plan", json={"required_level": "了解"}
    )).status_code == 404
    assert (await b.get(f"/api/skills/{sid}/questions")).status_code == 404
    assert (await b.delete(f"/api/skills/{sid}")).status_code == 404


async def test_favorite_annotations_listed_per_user(client_factory):
    """TC-USER-006b: 问一问收藏列表只返回本人的收藏，且只含 favorite 便签"""
    (a, _), (b, _) = await _two_users(client_factory)
    sid_a = (await a.post("/api/skills", json={"name": "A 技能", "notes": "说明"})).json()["id"]
    sid_b = (await b.post("/api/skills", json={"name": "B 技能", "notes": "说明"})).json()["id"]
    items = [
        {"id": "n1", "parentId": None, "anchor": None, "title": "收藏主题", "favorite": True,
         "messages": [{"role": "user", "content": "问"}, {"role": "ai", "content": "答"}], "createdAt": 10},
        {"id": "n2", "parentId": None, "anchor": None, "title": "普通主题",
         "messages": [], "createdAt": 20},
    ]
    await a.put(f"/api/skills/{sid_a}/annotations", json={"unit_key": "1,2", "items": items})
    await b.put(f"/api/skills/{sid_b}/annotations", json={
        "unit_key": "3", "items": [{**items[0], "id": "nb", "title": "B 收藏"}],
    })

    favs = (await a.get("/api/skills/favorites/annotations")).json()
    assert len(favs) == 1
    assert favs[0]["skill_id"] == sid_a
    assert favs[0]["skill_name"] == "A 技能"
    assert favs[0]["unit_key"] == "1,2"
    assert favs[0]["title"] == "收藏主题"
    assert favs[0]["question"] == "问" and favs[0]["answer"] == "答"


async def test_other_users_answers_do_not_score_graph(client_factory, db_session):
    """TC-USER-008: A 的答题记录不进 B 的图谱分（_node_evidence 按 user 过滤）"""
    (_, a_id), (b, b_id) = await _two_users(client_factory)

    b_skill = Skill(
        user_id=b_id, name="B 的技能",
        knowledge_graph=json.dumps(GRAPH, ensure_ascii=False),
    )
    db_session.add(b_skill)
    await db_session.flush()

    q = Question(
        user_id=a_id, type="single_choice", question_text="A 的题",
        options="[]", correct_answer="A",
        skill_ids=json.dumps([b_skill.id]), node_id="1",
    )
    db_session.add(q)
    await db_session.flush()
    session = QuizSession(
        user_id=a_id, mode="practice", question_ids=json.dumps([q.id]),
        status="completed",
    )
    db_session.add(session)
    await db_session.flush()
    db_session.add(QuizAnswer(
        session_id=session.id, question_id=q.id, user_answer="A", is_correct=True,
    ))
    await db_session.commit()

    graph = (await b.get(f"/api/skills/{b_skill.id}/graph")).json()
    assert graph["scores"]["1"]["score"] is None
    assert graph["scores"]["1"]["answered"] == 0


async def test_explain_topic_checks_skill_owner(client_factory):
    """TC-USER-009: explain-topic 带别人的 skill_id → 404"""
    (a, _), (b, _) = await _two_users(client_factory)
    sid = (await a.post("/api/skills", json={"name": "Rust", "notes": "系统语言"})).json()["id"]

    resp = await b.post("/api/ai/explain-topic", json={
        "skill_name": "Rust", "skill_id": sid,
    })
    assert resp.status_code == 404


# ─── 题库 ─────────────────────────────────────────────────────

async def test_question_isolation(client_factory, monkeypatch):
    """TC-USER-010: 题目列表/详情/删除隔离；场次不能塞别人的题"""
    async def fake_generate(**kwargs):
        return [{
            "type": "single_choice", "question_text": "React 的 hook 有哪些",
            "options": [{"key": "A", "text": "useState"}, {"key": "B", "text": "x"}],
            "correct_answer": "A",
        }]

    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", fake_generate)
    (a, _), (b, _) = await _two_users(client_factory)

    qs = (await a.post("/api/questions/generate", json={"counts": {}})).json()
    qid = qs[0]["id"]

    assert (await b.get("/api/questions")).json() == []
    assert (await b.get(f"/api/questions/{qid}")).status_code == 404
    assert (await b.delete(f"/api/questions/{qid}")).status_code == 404
    assert (await b.post(
        "/api/quiz/sessions", json={"mode": "practice", "question_ids": [qid]}
    )).status_code == 404

    # 自己的题可以开场次
    assert (await a.post(
        "/api/quiz/sessions", json={"mode": "practice", "question_ids": [qid]}
    )).status_code == 201


async def test_quiz_session_isolation(client_factory):
    """TC-USER-011: 场次列表/详情/交卷/删除按用户隔离"""
    (a, _), (b, _) = await _two_users(client_factory)
    sid = (await a.post(
        "/api/quiz/sessions", json={"mode": "practice", "question_ids": []}
    )).json()["id"]

    assert (await b.get("/api/quiz/sessions")).json() == []
    assert (await b.get(f"/api/quiz/sessions/{sid}")).status_code == 404
    assert (await b.post(
        f"/api/quiz/sessions/{sid}/submit", json={"answers": {}}
    )).status_code == 404
    assert (await b.delete(f"/api/quiz/sessions/{sid}")).status_code == 404


# ─── 费曼 / 岗位 ───────────────────────────────────

async def test_feynman_isolation(client_factory, monkeypatch):
    """TC-USER-013: 费曼房间列表/详情/发消息/问题/报告/删除按用户隔离"""
    (a, _), (b, _) = await _two_users(client_factory)

    async def fake_graph(name, notes=""):
        return {"nodes": [{"id": "1", "title": "块", "children": []}], "degraded": False, "issues": []}

    monkeypatch.setattr("app.api.skills.generate_knowledge_graph", fake_graph)
    skill_id = (await a.post("/api/skills", json={"name": "闭包", "notes": "测试用"})).json()["id"]
    await a.post(f"/api/skills/{skill_id}/graph")
    tid = (await a.post(
        "/api/feynman/topics", json={"skill_id": skill_id, "node_ids": ["1"]}
    )).json()["id"]

    assert (await b.get("/api/feynman/topics")).json() == []
    assert (await b.get(f"/api/feynman/topics/{tid}")).status_code == 404
    assert (await b.post(
        f"/api/feynman/topics/{tid}/message", json={"content": "讲"}
    )).status_code == 404
    assert (await b.post(
        f"/api/feynman/topics/{tid}/problems", json={"content": "卡点"}
    )).status_code == 404
    assert (await b.post(f"/api/feynman/topics/{tid}/report")).status_code == 404
    assert (await b.delete(f"/api/feynman/topics/{tid}")).status_code == 404


async def test_jobs_cache_isolated(client_factory, db_session, monkeypatch):
    """TC-USER-014: 刷新只换本人的岗位缓存，不动别人的"""
    async def empty(profile):
        return []

    monkeypatch.setattr("app.api.jobs.search_jobs", empty)
    (a, a_id), (b, b_id) = await _two_users(client_factory)
    db_session.add_all([
        Job(user_id=a_id, title="A 的岗位"),
        Job(user_id=b_id, title="B 的岗位"),
    ])
    await db_session.commit()

    await a.post("/api/jobs/refresh")

    assert (await a.get("/api/jobs")).json() == []
    assert [j["title"] for j in (await b.get("/api/jobs")).json()] == ["B 的岗位"]


async def test_skill_dedupe_scoped_to_user(client_factory, db_session):
    """TC-USER-015: bulk 导入的「已有跳过」也按本人判定"""
    (a, _), (b, _) = await _two_users(client_factory)
    await a.post("/api/skills", json={"name": "Docker", "notes": "容器"})

    resp = await b.post("/api/skills/bulk", json={"items": [
        {"name": "Docker", "category": "工具", "notes": "容器"},
    ]})
    assert resp.json()["created"] == ["Docker"]
