import asyncio
import json
import logging
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user, owned_or_404
from app.database.connection import get_db
from app.models.quiz import Question, QuizSession, QuizAnswer
from app.models.skill import Skill
from app.models.jd_analysis import JDAnalysis
from app.models.user import User
from app.schemas.quiz import (
    QuestionResponse, GenerateQuestionsRequest,
    CreateSessionRequest, SubmitAnswersRequest,
    QuizSessionResponse, QuizSessionDetailResponse,
    QuizAnswerResponse, SessionListItem,
    AssessmentStartRequest, AssessmentStartResponse,
)
from app.services.ai_service import (
    generate_quiz_questions, grade_essay_answer,
    _find_nodes, _render_graph_for_prompt, _all_ids,
)
from app.services.scoring import compute_scores

router = APIRouter(prefix="/api", tags=["quiz"])
logger = logging.getLogger(__name__)

# 初测题量：总数 12（8 单选 + 4 多选）。改题量只改这里。
_ASSESSMENT_COUNTS = {"single_choice": 8, "multi_choice": 4}
# AI 出题降级的占位题文案（ai_service._default_quiz_questions），初测不能把它当题收下
_QUIZ_DEGRADE_MARK = "AI 服务未配置"


# ─── Helpers ───────────────────────────────────────────────

def _question_to_dict(q: Question) -> dict:
    return {
        "id": q.id,
        "type": q.type,
        "question_text": q.question_text,
        "options": json.loads(q.options) if isinstance(q.options, str) else q.options,
        "correct_answer": q.correct_answer,
        "skill_ids": json.loads(q.skill_ids) if isinstance(q.skill_ids, str) else q.skill_ids,
        "node_id": q.node_id or "",
        "jd_analysis_id": q.jd_analysis_id,
        "created_at": q.created_at,
    }


def _session_to_dict(s: QuizSession) -> dict:
    return {
        "id": s.id,
        "mode": s.mode,
        "question_ids": json.loads(s.question_ids) if isinstance(s.question_ids, str) else s.question_ids,
        "status": s.status,
        "score": s.score,
        "total_questions": s.total_questions,
        "correct_count": s.correct_count,
        "started_at": s.started_at,
        "completed_at": s.completed_at,
    }


def _skill_context(s) -> str:
    """技能名 + 备注，作为出题的唯一技能语境。

    只给名字时歧义词只能瞎猜：技能名「harness」可能被出成 Harness.io 的 CI/CD，
    而用户要学的是 Agent Harness。备注是「这个技能具体指什么」的专用字段、用户手写，
    也是新增技能时的必填项。
    不带 category：它不可靠（新建表单默认值是「前端」，实测 12 条里 5 条是错的默认值），
    当判据用会把 AI 带偏。不带 source：只是来源标记，对消歧无帮助。
    """
    notes = (s.notes or "").strip()
    return f"{s.name}（{notes}）" if notes else s.name


def _jd_context(jd: JDAnalysis) -> str:
    """出题的 JD 语境：岗位 + 技术栈 + JD 原文（截断）。

    出题时传个 jd_analysis_id 数字给 AI 等于没传 —— 它看不到内容。
    跟 `_skill_context` 一个思路：拼成一段可读文本进 prompt。
    """
    head = " · ".join(p for p in (jd.company, jd.position) if p) or jd.title or f"JD #{jd.id}"
    try:
        stack = json.loads(jd.tech_stack) if isinstance(jd.tech_stack, str) else (jd.tech_stack or [])
    except Exception:
        stack = []
    items = []
    for it in stack:
        if isinstance(it, dict) and it.get("name"):
            lvl = it.get("required_level") or ""
            items.append(f"{it['name']}（{lvl}）" if lvl else it["name"])
    text = f"目标岗位：{head}"
    if items:
        text += "\nJD 技术栈：" + "、".join(items)
    if jd.jd_text:
        text += "\nJD 原文（截断）：" + jd.jd_text[:1200]
    return text


def _answer_to_dict(a: QuizAnswer) -> dict:
    return {
        "id": a.id,
        "session_id": a.session_id,
        "question_id": a.question_id,
        "user_answer": a.user_answer,
        "is_correct": a.is_correct,
        "ai_score": a.ai_score,
        "ai_feedback": a.ai_feedback,
        "ai_reference": a.ai_reference,
        "answered_at": a.answered_at,
    }


# ─── Question Generation ──────────────────────────────────

@router.post("/questions/generate", response_model=list[QuestionResponse])
async def generate_questions(
    data: GenerateQuestionsRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """AI 生成题目（刷题模式）"""
    if data.mode == "exam":
        counts = {"single_choice": 10, "multi_choice": 5, "essay": 3}
    else:
        counts = data.counts

    # 单元级出题：块从技能的图谱里取，前端只报 node_ids（同复盘⑤，前端不传内容）
    block: list = []
    skill_ids = data.skill_ids or ([data.skill_id] if data.skill_id else [])
    if data.skill_id and data.node_ids:
        skill = (await db.execute(select(Skill).where(
            Skill.id == data.skill_id, Skill.user_id == user.id
        ))).scalar_one_or_none()
        # 没生成图谱 / 技能不存在 / 不属于本人 → 块为空照常出题，只是不挂节点
        if skill and skill.knowledge_graph:
            try:
                block = _find_nodes(json.loads(skill.knowledge_graph)["nodes"], set(data.node_ids))
            except Exception as e:
                logger.warning(f"出题取图谱块失败，按无块降级: {e}")

    # Get skill context if skill_ids are provided（只认本人的技能，别人的 id 按未知技能降级）
    skill_names = []
    if skill_ids:
        skill_result = await db.execute(
            select(Skill).where(Skill.id.in_(skill_ids), Skill.user_id == user.id)
        )
        skill_names = [_skill_context(s) for s in skill_result.scalars().all()]
        if not skill_names:
            skill_names = [f"skill_{sid}" for sid in skill_ids]

    # JD 语境：查出来拼成文本再进 prompt（只传 ID 等于没传，AI 看不到内容）
    jd_context = ""
    jd_id = None
    if data.jd_analysis_id:
        jd = await owned_or_404(db, JDAnalysis, data.jd_analysis_id, user.id, "JD 分析不存在")
        jd_context = _jd_context(jd)
        jd_id = jd.id

    # Call AI to generate questions
    questions_data = await generate_quiz_questions(
        mode=data.mode,
        skill_names=skill_names,
        jd_context=jd_context,
        counts=counts,
        block_context=_render_graph_for_prompt(block) if block else "",
    )

    # Save to DB。AI 编的 node_id 落库后分数会挂到不存在的节点上，
    # 界面永远少一块还查不出原因 —— 只认块里的 id，编的一律清空
    valid_ids = _all_ids(block)
    created = []
    for qd in questions_data:
        node_id = qd.get("node_id") or ""
        if node_id not in valid_ids:
            node_id = ""
        question = Question(
            user_id=user.id,
            type=qd["type"],
            question_text=qd["question_text"],
            options=json.dumps(qd.get("options", []), ensure_ascii=False),
            correct_answer=qd.get("correct_answer", ""),
            skill_ids=json.dumps(skill_ids, ensure_ascii=False),
            node_id=node_id,
            jd_analysis_id=jd_id,
        )
        db.add(question)
        created.append(question)

    await db.commit()
    for q in created:
        await db.refresh(q)
    return [_question_to_dict(q) for q in created]


# ─── Questions CRUD ───────────────────────────────────────

@router.get("/questions", response_model=list[QuestionResponse])
async def list_questions(
    skill_id: int | None = None,
    jd_analysis_id: int | None = None,
    qtype: str | None = None,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    query = select(Question).where(Question.user_id == user.id).order_by(Question.created_at.desc())
    if jd_analysis_id:
        query = query.where(Question.jd_analysis_id == jd_analysis_id)
    if qtype:
        query = query.where(Question.type == qtype)
    result = await db.execute(query)
    rows = result.scalars().all()
    if skill_id:
        # 曾经用 LIKE '%"1"%' 过滤，永远匹配不到（静默返回空列表），见 Question.skill_id_list
        rows = [q for q in rows if skill_id in q.skill_id_list]
    return [_question_to_dict(q) for q in rows]


@router.get("/questions/{question_id}", response_model=QuestionResponse)
async def get_question(
    question_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    q = await owned_or_404(db, Question, question_id, user.id, "题目不存在")
    return _question_to_dict(q)


@router.delete("/questions/{question_id}", status_code=204)
async def delete_question(
    question_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    q = await owned_or_404(db, Question, question_id, user.id, "题目不存在")
    await db.delete(q)
    await db.commit()


# ─── Skill Assessment ─────────────────────────────────────

def _alloc_assessment(unit_count: int) -> list[tuple[int, int]]:
    """把 8 单选 + 4 多选尽量均摊到 n 个单元，余数从前往后各加 1。"""
    def spread(total: int) -> list[int]:
        base, rem = divmod(total, unit_count)
        return [base + (1 if i < rem else 0) for i in range(unit_count)]

    return list(zip(spread(_ASSESSMENT_COUNTS["single_choice"]), spread(_ASSESSMENT_COUNTS["multi_choice"])))


def _clean_assessment_questions(raw, counts: dict, unit_id: str) -> list[dict]:
    """收下能判分的题，盖掉 AI 的 node_id。

    初测的分数落点是单元（顶层节点），不是 AI 随手标的子节点 —— 服务端统一写
    node_id=unit_id。问答题不入初测；坏选项/坏答案直接丢，避免出成没法判的题。
    """
    if not isinstance(raw, list):
        return []
    picked = {"single_choice": 0, "multi_choice": 0}
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        typ = item.get("type")
        if typ not in picked or picked[typ] >= counts.get(typ, 0):
            continue
        text = (item.get("question_text") or "").strip()
        if not text or _QUIZ_DEGRADE_MARK in text:
            continue
        options = item.get("options")
        if not isinstance(options, list):
            continue
        keys = {o.get("key") for o in options
                if isinstance(o, dict) and o.get("key") and o.get("text")}
        if len(keys) < 2:
            continue
        answer = item.get("correct_answer")
        if not isinstance(answer, str):
            continue
        letters = {a.strip() for a in answer.split(",") if a.strip()}
        if not letters or not letters <= keys:
            continue
        if typ == "single_choice" and len(letters) != 1:
            continue
        if typ == "multi_choice" and len(letters) < 2:
            continue
        picked[typ] += 1
        out.append({
            "type": typ,
            "question_text": text,
            "options": options,
            "correct_answer": answer.strip(),
            "node_id": unit_id,
        })
    return out


@router.post("/quiz/assessment", response_model=AssessmentStartResponse, status_code=201)
async def start_assessment(
    data: AssessmentStartRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """技能初测：按图谱顶层单元逐块出题，建一个 assessment 场次。

    分数落在单元层：每题 node_id 都是顶层单元 id，结果页只统计本场作答。
    没图谱 409 —— 不在这里生成/重生成图谱（A5：节点 id 是分数与笔记的锚）。
    """
    skill = await owned_or_404(db, Skill, data.skill_id, user.id, "技能不存在")
    if not skill.knowledge_graph:
        raise HTTPException(status_code=409, detail="请先生成知识图谱，初测按图谱顶层单元出题")

    try:
        nodes = json.loads(skill.knowledge_graph).get("nodes") or []
    except Exception as e:
        logger.warning(f"初测读取技能 {skill.id} 图谱失败: {e}")
        nodes = []
    units = [n for n in nodes if isinstance(n, dict) and n.get("id")]
    if not units:
        raise HTTPException(status_code=409, detail="知识图谱不可用，请重新生成")

    alloc = _alloc_assessment(len(units))
    results = await asyncio.gather(*[
        generate_quiz_questions(
            mode="assessment",
            skill_names=[_skill_context(skill)],
            counts={"single_choice": s, "multi_choice": m, "essay": 0},
            block_context=_render_graph_for_prompt([unit]),
        )
        for unit, (s, m) in zip(units, alloc)
    ], return_exceptions=True)

    prepared = []
    for unit, (s, m), raw in zip(units, alloc, results):
        if isinstance(raw, Exception):
            logger.warning(f"初测单元 {unit['id']} 出题失败: {raw}")
            continue
        prepared += _clean_assessment_questions(raw, {"single_choice": s, "multi_choice": m}, unit["id"])

    # 全部单元都失败 = AI 不可用，不建空场次（失败态不落库）
    if not prepared:
        raise HTTPException(status_code=503, detail="AI 出题服务暂不可用，请稍后再试")

    questions = [
        Question(
            user_id=user.id,
            type=p["type"],
            question_text=p["question_text"],
            options=json.dumps(p["options"], ensure_ascii=False),
            correct_answer=p["correct_answer"],
            skill_ids=json.dumps([skill.id], ensure_ascii=False),
            node_id=p["node_id"],
        )
        for p in prepared
    ]
    db.add_all(questions)
    await db.flush()

    session = QuizSession(
        user_id=user.id,
        mode="assessment",
        question_ids=json.dumps([q.id for q in questions], ensure_ascii=False),
        total_questions=len(questions),
    )
    db.add(session)
    await db.commit()
    await db.refresh(session)
    return {"session_id": session.id, "skill_id": skill.id, "total_questions": session.total_questions}


async def _assessment_unit_meta(
    db: AsyncSession, questions: list[dict], answers: list[dict], user_id: int,
) -> dict:
    """初测详情的单元分。只用本场作答（不碰 _node_evidence），未答=null。

    与工作台口径不同：工作台累计全部历史证据，且子节点证据会覆盖顶层证据。
    """
    skill_id = next((q["skill_ids"][0] for q in questions if q.get("skill_ids")), None)
    if not skill_id:
        return {"skill_id": None, "skill_name": None, "unit_scores": None}
    skill = (await db.execute(
        select(Skill).where(Skill.id == skill_id, Skill.user_id == user_id)
    )).scalar_one_or_none()
    if not skill:
        return {"skill_id": None, "skill_name": None, "unit_scores": None}
    base = {"skill_id": skill.id, "skill_name": skill.name}
    if not skill.knowledge_graph:
        return {**base, "unit_scores": None}
    try:
        nodes = json.loads(skill.knowledge_graph).get("nodes") or []
    except Exception:
        return {**base, "unit_scores": None}

    answer_map = {a["question_id"]: a for a in answers}
    evidence: dict[str, dict[str, list[int]]] = {}
    for q in questions:
        a = answer_map.get(q["id"])
        if not a or not q["node_id"] or a["is_correct"] is None:
            continue
        score = 100 if a["is_correct"] else (a["ai_score"] if a["ai_score"] is not None else 0)
        evidence.setdefault(q["node_id"], {}).setdefault("quiz", []).append(score)
    scores = compute_scores(nodes, evidence)

    unit_scores = []
    for u in nodes:
        if not isinstance(u, dict) or not u.get("id"):
            continue
        qs = [q for q in questions if q["node_id"] == u["id"]]
        unit_scores.append({
            "id": u["id"],
            "title": u.get("title", ""),
            "score": (scores.get(u["id"]) or {}).get("score"),
            "question_count": len(qs),
            "answered": sum(1 for q in qs if q["id"] in answer_map),
        })
    return {**base, "unit_scores": unit_scores}


# ─── Quiz Sessions ────────────────────────────────────────

@router.post("/quiz/sessions", response_model=QuizSessionResponse, status_code=201)
async def create_session(
    data: CreateSessionRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    # 只收本人的题目：别人的 question_id 混进场次，交卷时会替他判分
    if data.question_ids:
        owned = set((await db.execute(
            select(Question.id).where(
                Question.id.in_(data.question_ids), Question.user_id == user.id
            )
        )).scalars().all())
        if any(qid not in owned for qid in data.question_ids):
            raise HTTPException(status_code=404, detail="题目不存在")

    session = QuizSession(
        user_id=user.id,
        mode=data.mode,
        question_ids=json.dumps(data.question_ids, ensure_ascii=False),
        total_questions=len(data.question_ids),
    )
    db.add(session)
    await db.commit()
    await db.refresh(session)
    return _session_to_dict(session)


@router.get("/quiz/sessions", response_model=list[SessionListItem])
async def list_sessions(
    mode: str | None = None,
    status: str | None = None,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    query = select(QuizSession).where(QuizSession.user_id == user.id).order_by(
        QuizSession.started_at.desc()
    )
    if mode:
        query = query.where(QuizSession.mode == mode)
    if status:
        query = query.where(QuizSession.status == status)
    result = await db.execute(query)
    sessions = result.scalars().all()
    return [_session_to_dict(s) for s in sessions]


@router.get("/quiz/sessions/{session_id}", response_model=QuizSessionDetailResponse)
async def get_session(
    session_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    session = await owned_or_404(db, QuizSession, session_id, user.id, "场次不存在")

    session_dict = _session_to_dict(session)
    question_ids = session_dict["question_ids"]

    # Load questions
    questions = []
    if question_ids:
        q_result = await db.execute(
            select(Question).where(Question.id.in_(question_ids))
        )
        questions = [_question_to_dict(q) for q in q_result.scalars().all()]

    # Load answers
    a_result = await db.execute(
        select(QuizAnswer).where(QuizAnswer.session_id == session_id)
    )
    answers = [_answer_to_dict(a) for a in a_result.scalars().all()]

    detail = {**session_dict, "questions": questions, "answers": answers}
    if session.mode == "assessment":
        detail.update(await _assessment_unit_meta(db, questions, answers, user.id))
    return detail


@router.delete("/quiz/sessions/{session_id}", status_code=204)
async def delete_session(
    session_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    session = await owned_or_404(db, QuizSession, session_id, user.id, "场次不存在")
    await db.delete(session)
    await db.commit()


@router.post("/quiz/sessions/{session_id}/submit")
async def submit_session(
    session_id: int,
    data: SubmitAnswersRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """交卷：批量提交答案 + AI 判卷"""
    session = await owned_or_404(db, QuizSession, session_id, user.id, "场次不存在")
    if session.status == "completed":
        raise HTTPException(status_code=400, detail="该场次已交卷")

    question_ids = json.loads(session.question_ids) if isinstance(session.question_ids, str) else session.question_ids

    # Load questions for grading
    questions_map = {}
    if question_ids:
        q_result = await db.execute(
            select(Question).where(Question.id.in_(question_ids))
        )
        for q in q_result.scalars().all():
            questions_map[q.id] = q

    correct_count = 0
    total_score = 0
    total_questions = len(question_ids)

    for question_id, user_answer in data.answers.items():
        question = questions_map.get(int(question_id))
        if not question:
            continue

        is_correct = None
        ai_score = None
        ai_feedback = ""
        ai_reference = ""

        if question.type in ("single_choice", "multi_choice"):
            # Direct comparison for choice questions
            correct = question.correct_answer.strip()
            user = user_answer.strip()
            if question.type == "multi_choice":
                # 容忍 AI 写的 "A, C" 带空格（prompt 已要求无空格，但生成端不保证）
                is_correct = {a.strip() for a in user.split(",")} == {a.strip() for a in correct.split(",")}
            else:
                is_correct = user == correct
            if is_correct:
                correct_count += 1
                total_score += 100
            ai_reference = correct
        else:
            # Essay: AI grading
            try:
                grade_result = await grade_essay_answer(question.question_text, user_answer, question.correct_answer)
                is_correct = None  # essay doesn't have binary correct
                ai_score = grade_result.get("score", 50)
                ai_feedback = grade_result.get("feedback", "")
                ai_reference = grade_result.get("reference", question.correct_answer)
                total_score += ai_score
            except Exception:
                # 评分没跑成 = 未测，不是 0 分（同 proficiency 的 NULL 语义）
                ai_score = None
                ai_feedback = "AI 评分暂不可用"
                ai_reference = question.correct_answer

        answer = QuizAnswer(
            session_id=session_id,
            question_id=question_id,
            user_answer=user_answer,
            is_correct=is_correct,
            ai_score=ai_score,
            ai_feedback=ai_feedback,
            ai_reference=ai_reference,
        )
        db.add(answer)

    # Update session
    session.status = "completed"
    session.correct_count = correct_count
    if total_questions > 0:
        session.score = round(total_score / total_questions)
    session.completed_at = datetime.utcnow()

    await db.commit()
    return {"status": "ok", "score": session.score, "correct_count": correct_count, "total": total_questions}
