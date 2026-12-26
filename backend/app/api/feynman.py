import asyncio
import json
import logging
import os
import re
import tempfile

from contextlib import suppress

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse, FileResponse
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user, owned_or_404
from app.database.connection import get_db
from app.models.feynman import (
    FeynmanTopic, FeynmanMessage, FeynmanProblem, FeynmanRubricEvidence, FeynmanQuestion,
)
from app.models.skill import Skill
from app.models.user import User
from app.schemas.feynman import (
    CreateTopicRequest,
    MessageRequest,
    FeynmanTopicResponse,
    FeynmanTopicListItem,
    FeynmanMessageResponse,
    CreateProblemRequest,
    UpdateProblemRequest,
    FeynmanProblemResponse,
    QuestionStatusRequest,
)
from app.services import feynman as feynman_service
from app.services import quota, rubric

router = APIRouter(prefix="/api/feynman", tags=["feynman"])

logger = logging.getLogger(__name__)


def _question_to_dict(q: FeynmanQuestion) -> dict:
    return {
        "id": q.id,
        "question": q.question,
        "dimension": q.dimension or "",
        "node_id": q.node_id,
        "status": q.status,
        "created_at": q.created_at,
    }


def _norm_question(text: str) -> str:
    return re.sub(r"\s+", "", text or "").lower()


MAX_OPEN_QUESTIONS = 60


async def _enqueue_questions(
    topic_id: int, updates: list[dict], db: AsyncSession,
) -> None:
    """把诊断器给的候选追问写进问题队列（按题面去重；开着的太多就不再加）。"""
    open_count = (await db.execute(
        select(func.count(FeynmanQuestion.id)).where(
            FeynmanQuestion.topic_id == topic_id,
            FeynmanQuestion.status == "open",
        )
    )).scalar_one()
    if open_count >= MAX_OPEN_QUESTIONS:
        return
    existing = (await db.execute(
        select(FeynmanQuestion.question).where(FeynmanQuestion.topic_id == topic_id)
    )).scalars().all()
    seen = {_norm_question(q) for q in existing}
    added = 0
    for u in updates:
        for text in (u.get("follow_up") or [])[:2]:
            text = str(text).strip()
            norm = _norm_question(text)
            if not text or not norm or norm in seen:
                continue
            seen.add(norm)
            db.add(FeynmanQuestion(
                topic_id=topic_id, question=text[:500],
                dimension=u.get("dimension") or "", node_id=u.get("node_id"),
                status="open",
            ))
            added += 1
            if open_count + added >= MAX_OPEN_QUESTIONS:
                break
        if open_count + added >= MAX_OPEN_QUESTIONS:
            break
    if added:
        await db.commit()


def _problem_to_dict(p: FeynmanProblem) -> dict:    return {
        "id": p.id,
        "topic_id": p.topic_id,
        "content": p.content,
        "source": p.source,
        "node_id": p.node_id,
        "dimension": p.dimension or "",
        "status": p.status,
        "created_at": p.created_at,
        "resolved_at": p.resolved_at,
    }


def _pending_terms_of(t: FeynmanTopic) -> list[dict]:
    try:
        data = json.loads(t.pending_terms) if t.pending_terms else []
    except Exception:
        return []
    return [d for d in data if isinstance(d, dict) and d.get("term")]


def _topic_to_dict(t: FeynmanTopic) -> dict:
    return {
        "id": t.id,
        "skill_id": t.skill_id,
        "name": t.name,
        "level": t.level,
        "status": t.status,
        "breadth_left": t.breadth_left,
        "depth_left": t.depth_left,
        "learning_summary": json.loads(t.learning_summary) if t.learning_summary else None,
        "weak_points": json.loads(t.weak_points) if t.weak_points else [],
        "knowledge_points": json.loads(t.knowledge_points) if t.knowledge_points else [],
        "covered_points": json.loads(t.covered_points) if t.covered_points else [],
        "mentioned_points": json.loads(t.mentioned_points) if t.mentioned_points else [],
        "pending_terms": json.loads(t.pending_terms) if t.pending_terms else [],
        "created_at": t.created_at,
        "updated_at": t.updated_at,
    }


def _evidence_to_dict(e: FeynmanRubricEvidence) -> dict:
    return {
        "id": e.id,
        "message_id": e.message_id,
        "node_id": e.node_id,
        "dimension": e.dimension,
        "score": e.score,
        "evidence": json.loads(e.evidence) if e.evidence else [],
        "judge_reason": e.judge_reason or "",
        "missing": json.loads(e.missing) if e.missing else [],
        "follow_up": json.loads(e.follow_up) if e.follow_up else [],
        "confidence": e.confidence or "medium",
        "created_at": e.created_at,
    }


async def _load_problems(topic_id: int, db: AsyncSession) -> list[FeynmanProblem]:
    result = await db.execute(
        select(FeynmanProblem).where(FeynmanProblem.topic_id == topic_id).order_by(FeynmanProblem.id)
    )
    return list(result.scalars().all())


async def _load_evidence(topic_id: int, db: AsyncSession) -> list[FeynmanRubricEvidence]:
    result = await db.execute(
        select(FeynmanRubricEvidence)
        .where(FeynmanRubricEvidence.topic_id == topic_id)
        .order_by(FeynmanRubricEvidence.id)
    )
    return list(result.scalars().all())


async def _has_open_problems(topic_id: int, db: AsyncSession) -> bool:
    result = await db.execute(
        select(FeynmanProblem.id)
        .where(FeynmanProblem.topic_id == topic_id, FeynmanProblem.status == "open")
        .limit(1)
    )
    return result.scalar_one_or_none() is not None


async def _resolve_all_open(topic_id: int, db: AsyncSession) -> None:
    """自动解决：某轮诊断干净时清空手动记录的未解决项（非破坏式，保留可见可重开）。

    自动记录的降级项（source=rubric）不在这里清，等准确性回到 0.9 再解决。
    """
    result = await db.execute(
        select(FeynmanProblem).where(
            FeynmanProblem.topic_id == topic_id,
            FeynmanProblem.status == "open",
            FeynmanProblem.source == "manual",
        )
    )
    for p in result.scalars().all():
        p.status = "resolved"
        p.resolved_at = func.now()


async def _open_auto_problems(topic_id: int, db: AsyncSession) -> list[FeynmanProblem]:
    result = await db.execute(
        select(FeynmanProblem).where(
            FeynmanProblem.topic_id == topic_id,
            FeynmanProblem.status == "open",
            FeynmanProblem.source == "rubric",
        )
    )
    return list(result.scalars().all())


def _msg_to_dict(m: FeynmanMessage) -> dict:
    return {
        "id": m.id,
        "role": m.role,
        "content": m.content,
        "level": m.level,
        "action": m.action,
        "created_at": m.created_at,
    }


def _msg_json(m: FeynmanMessage) -> dict:
    """SSE 里直接 json.dumps 的版本：Pydantic 负责把 datetime 变成 ISO 串"""
    return FeynmanMessageResponse(**_msg_to_dict(m)).model_dump(mode="json")


def _points_of(topic: FeynmanTopic) -> list[dict]:
    """房间的点单：选中的第二层主题 + 它们的直接子点（建房间时从技能图谱冻结）。

    `parent_id` 为空的才是可讲主题；有 `parent_id` 的是该主题的覆盖清单。
    """
    return json.loads(topic.knowledge_points) if topic.knowledge_points else []


def _top_evidence_of(topic: FeynmanTopic, evidence: list[FeynmanRubricEvidence]) -> list[FeynmanRubricEvidence]:
    """五维现状/报告只认第二层主题的证据；第三层子点的错误只影响覆盖。"""
    top_ids = {p["id"] for p in _points_of(topic) if not p.get("parent_id")}
    return [e for e in evidence if not top_ids or e.node_id in top_ids]


async def _load_topic(topic_id: int, db: AsyncSession, user_id: int) -> FeynmanTopic:
    return await owned_or_404(db, FeynmanTopic, topic_id, user_id, "房间不存在")


async def _load_messages(topic_id: int, db: AsyncSession) -> list[FeynmanMessage]:
    # 同一秒内连发两条时 created_at 会撞在一起，id 才是稳定的时间顺序
    result = await db.execute(
        select(FeynmanMessage).where(FeynmanMessage.topic_id == topic_id).order_by(FeynmanMessage.id)
    )
    return list(result.scalars().all())


# ─── Rubric 配置（前端渲染五维说明 / 档位）─────────────
@router.get("/rubric")
async def get_rubric_config():
    return {
        "version": rubric.RUBRIC_VERSION,
        "dimensions": rubric.DIMENSIONS,
        "actions": rubric.ACTION_LABELS,
    }


# ─── 创建房间 ────────────────────────────────────────────
@router.post("/topics", response_model=FeynmanTopicResponse, status_code=201)
async def create_topic(
    data: CreateTopicRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """从技能图谱创建房间：默认覆盖全部顶层主题；也兼容显式 node_ids（可多选）"""
    if data.skill_id is None:
        raise HTTPException(status_code=400, detail="请选择技能")
    requested = list(dict.fromkeys(n for n in (data.node_ids or []) if n))

    skill = await owned_or_404(db, Skill, data.skill_id, user.id, "技能不存在")
    if not skill.knowledge_graph:
        raise HTTPException(status_code=409, detail="这个技能还没有可用的知识图谱")
    try:
        nodes = json.loads(skill.knowledge_graph)["nodes"]
    except Exception:
        raise HTTPException(status_code=409, detail="这个技能的知识图谱解析失败")

    top = {n["id"]: n for n in nodes if isinstance(n, dict) and n.get("id")}
    node_ids = requested or list(top)
    if not node_ids:
        raise HTTPException(status_code=409, detail="这个技能的知识图谱没有可用主题")
    if any(nid not in top for nid in node_ids):
        raise HTTPException(status_code=400, detail="只能选图谱的第二层主题")

    points: list[dict] = []
    for nid in node_ids:
        n = top[nid]
        points.append({"id": nid, "title": n.get("title", ""), "parent_id": None})
        for c in n.get("children") or []:
            if isinstance(c, dict) and c.get("id"):
                points.append({"id": c["id"], "title": c.get("title", ""), "parent_id": nid})

    base = skill.name or "费曼学习"
    if requested:
        titles = [top[nid].get("title") or nid for nid in node_ids]
        auto = f"{base}·{'·'.join(titles)}"[:200]
        given = data.name.strip()[:200] if data.name and data.name.strip() else ""
        name = given if given.startswith(f"{base}·") else auto
    else:
        name = base[:200]

    await quota.enforce(db, user, "feynman_room")
    topic = FeynmanTopic(
        user_id=user.id,
        skill_id=data.skill_id, name=name, level=1, status="learning", breadth_left=2, depth_left=2,
        knowledge_points=json.dumps(points, ensure_ascii=False),
    )
    db.add(topic)
    await db.commit()
    await db.refresh(topic)
    return FeynmanTopicResponse(**_topic_to_dict(topic), messages=[])


# ─── 房间列表 ───────────────────────────────────────────
@router.get("/topics", response_model=list[FeynmanTopicListItem])
async def list_topics(
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(FeynmanTopic)
        .where(FeynmanTopic.user_id == user.id)
        .order_by(FeynmanTopic.updated_at.desc())
    )
    topics = result.scalars().all()

    items = []
    for t in topics:
        count = await db.execute(
            select(FeynmanMessage.id).where(FeynmanMessage.topic_id == t.id)
        )
        items.append(FeynmanTopicListItem(
            **_topic_to_dict(t),
            topic_ids=[p["id"] for p in _points_of(t) if not p.get("parent_id")],
            has_problems=await _has_open_problems(t.id, db),
            total_messages=len(count.scalars().all()),
        ))
    return items


# ─── 房间详情 ───────────────────────────────────────────
@router.get("/topics/{topic_id}", response_model=FeynmanTopicResponse)
async def get_topic(
    topic_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    topic = await _load_topic(topic_id, db, user.id)
    messages = [_msg_to_dict(m) for m in await _load_messages(topic_id, db)]
    problems = [_problem_to_dict(p) for p in await _load_problems(topic_id, db)]
    evidence = await _load_evidence(topic_id, db)
    questions = (await db.execute(
        select(FeynmanQuestion)
        .where(FeynmanQuestion.topic_id == topic_id)
        .order_by(FeynmanQuestion.created_at, FeynmanQuestion.id)
    )).scalars().all()
    return FeynmanTopicResponse(
        **_topic_to_dict(topic),
        problems=problems,
        messages=messages,
        question_queue=[_question_to_dict(q) for q in questions],
        evidence=[_evidence_to_dict(e) for e in evidence],
        rubric_state=rubric.state_summary(_top_evidence_of(topic, evidence)),
    )


# ─── 建房开场：示例讲述（用户侧）+ 鼓励（房间侧），只生成一次 ─────
@router.post("/topics/{topic_id}/opening")
async def opening(
    topic_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """房间开场：先代拟一句初学者水平的模糊讲述，房间只鼓励继续。
    已生成过就回放（`opening_hint` = 示例，`opening` = 房间回应），不重跑 AI。"""
    topic = await _load_topic(topic_id, db, user.id)
    existing_opening = (await db.execute(
        select(FeynmanMessage)
        .where(FeynmanMessage.topic_id == topic_id, FeynmanMessage.action == "opening")
        .order_by(FeynmanMessage.id)
    )).scalars().first()
    existing_seed = (await db.execute(
        select(FeynmanMessage)
        .where(FeynmanMessage.topic_id == topic_id, FeynmanMessage.action == "opening_hint")
        .order_by(FeynmanMessage.id)
    )).scalars().first()

    skill = await db.get(Skill, topic.skill_id) if topic.skill_id else None
    topic_titles = [p["title"] for p in _points_of(topic) if not p.get("parent_id")]

    async def event_stream():
        if existing_opening:
            if existing_seed:
                yield f"data: {json.dumps({'type': 'seed', 'message': _msg_json(existing_seed)}, ensure_ascii=False)}\n\n"
            yield f"data: {json.dumps({'type': 'delta', 'text': existing_opening.content}, ensure_ascii=False)}\n\n"
            yield f"data: {json.dumps({'type': 'done', 'message': _msg_json(existing_opening)}, ensure_ascii=False)}\n\n"
            return

        data = await feynman_service.feynman_opening(
            skill.name if skill else "", topic.name, topic_titles,
        )
        seed_text = str(data.get("seed") or "").strip()
        feedback = str(data.get("feedback") or "").strip()
        if not feedback:
            # 失败静默：不建空消息，前端收起开场态
            yield f"data: {json.dumps({'type': 'done', 'degraded': True}, ensure_ascii=False)}\n\n"
            return

        seed_msg = None
        if seed_text:
            seed_msg = FeynmanMessage(
                topic_id=topic_id, role="user", content=seed_text, level=None, action="opening_hint",
            )
            db.add(seed_msg)
        msg = FeynmanMessage(topic_id=topic_id, role="ai", content=feedback, level=None, action="opening")
        db.add(msg)
        await db.commit()
        await db.refresh(msg)
        if seed_msg:
            await db.refresh(seed_msg)
            yield f"data: {json.dumps({'type': 'seed', 'message': _msg_json(seed_msg)}, ensure_ascii=False)}\n\n"
        yield f"data: {json.dumps({'type': 'delta', 'text': feedback}, ensure_ascii=False)}\n\n"
        yield f"data: {json.dumps({'type': 'done', 'message': _msg_json(msg)}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


# ─── 发消息（SSE：五维诊断 → 按动作流式回复）──────────────
@router.post("/topics/{topic_id}/message")
async def send_message(
    topic_id: int, data: MessageRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    topic = await _load_topic(topic_id, db, user.id)
    if topic.status == "completed":
        raise HTTPException(status_code=400, detail="该房间已完成学习")
    content = data.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="讲解不能为空")

    points = _points_of(topic)
    topics = {p["id"] for p in points if not p.get("parent_id")}
    user_node = data.node_id
    if not user_node:
        raise HTTPException(status_code=400, detail="请先选一个主题再讲")
    if user_node not in topics:
        raise HTTPException(status_code=400, detail="只能讲房间里的第二层主题")
    children = [p["id"] for p in points if p.get("parent_id") == user_node]

    user_msg = FeynmanMessage(topic_id=topic_id, role="user", content=content, action="teaching")
    db.add(user_msg)
    await db.commit()
    await db.refresh(user_msg)

    messages = [_msg_to_dict(m) for m in await _load_messages(topic_id, db)]
    history = [{"role": m["role"], "content": m["content"]} for m in messages]
    previous_actions = [m["action"] for m in messages if m["role"] == "ai" and m["action"]][-3:]

    # 只告诉诊断器「这个节点哪些维已有证据」，不给分数 —— 防止它顺着上次的分数抬分
    previous_evidence = await _load_evidence(topic_id, db)
    evidenced = {e.dimension for e in previous_evidence if e.node_id == user_node}
    prior_by_dim: dict[str, list] = {}
    for e in previous_evidence:
        if e.node_id == user_node:
            prior_by_dim.setdefault(e.dimension, []).append(e)
    prior_stable = rubric.stable_scores(prior_by_dim)
    pending_all = _pending_terms_of(topic)
    pending_for_node = [t for t in pending_all if t.get("node_id") == user_node]

    # 阶段 A：五维诊断（在 endpoint 内完成，session 生命周期确定）
    # 旁听反馈与诊断并行，省一轮等待：一句具体表扬 + 一句复述
    reflect_task = asyncio.create_task(feynman_service.reflect_round(topic.name, content))
    assessed = await feynman_service.diagnose_rubric(
        topic.name, history, points, user_node, evidenced, pending_terms=pending_for_node
    )
    off_topic = rubric.sanitize_off_topic(assessed, topics - {user_node}, user_node, content)
    if off_topic:
        reflect_task.cancel()
        with suppress(asyncio.CancelledError):
            await reflect_task
        titles = {p["id"]: p.get("title", "") for p in points}
        actual_title = titles.get(off_topic["node_id"], "")
        current_title = titles.get(user_node, "")
        notice = (
            f"这轮讲的内容看起来是「{actual_title}」，不在当前主题「{current_title}」下。"
            f"请先在标题旁的主题选择器切到「{actual_title}」再讲，这轮不计入「{current_title}」的五维。"
        )
        ready = rubric.is_ready(rubric.stable_scores(prior_by_dim))
        try:
            covered = (
                {str(x) for x in (json.loads(topic.covered_points) or [])}
                if topic.covered_points else set()
            )
        except (TypeError, ValueError):
            covered = set()
        coverage = rubric.coverage_ratio(children, covered)

        async def off_topic_stream():
            yield f"data: {json.dumps({'type': 'diagnosis', 'action': 'off_topic', 'focus_dimension': None, 'node_id': user_node, 'dimensions': [], 'term_issues': [], 'hard_error': False, 'ready': ready, 'covered_children': [], 'mentioned_children': [], 'coverage': coverage, 'degraded': False, 'off_topic': {'node_id': off_topic['node_id'], 'title': actual_title}}, ensure_ascii=False)}\n\n"
            yield f"data: {json.dumps({'type': 'response', 'content': notice, 'done': False}, ensure_ascii=False)}\n\n"
            db.add(FeynmanMessage(
                topic_id=topic_id, role="ai", content=notice, level=None, action="off_topic",
            ))
            await db.commit()
            yield f"data: {json.dumps({'type': 'done', 'done': True, 'action': 'off_topic', 'focus_dimension': None, 'ready': ready, 'degraded': False}, ensure_ascii=False)}\n\n"

        return StreamingResponse(off_topic_stream(), media_type="text/event-stream")

    reflection = await reflect_task
    updates, term_issues, _diag_node, degraded = rubric.sanitize_diagnosis(
        assessed, topics | set(children), content, force_node=user_node
    )
    covered_children = rubric.sanitize_coverage(assessed, set(children), content)
    mentioned_children = rubric.sanitize_mentions(assessed, set(children), content)
    # 术语队列：讲清的出队，新发现的上队尾；队列只装「还没用日常语言讲清」的术语
    resolved_terms = rubric.sanitize_resolved_terms(assessed, pending_for_node, content)
    pending_all = rubric.merge_pending_terms(
        pending_all, resolved_terms, [t["term"] for t in term_issues], node_id=user_node
    )
    pending_for_node = [t for t in pending_all if t.get("node_id") == user_node]
    # 覆盖必须有本轮准确性 ≥0.6 背书；提及保留（讲错 / 含糊 → 图谱黄框，只提示不计覆盖）
    turn_accuracy = next(
        (u["score"] for u in updates if u["dimension"] == "accuracy"), None
    )
    if turn_accuracy is None or turn_accuracy < 0.6:
        covered_children = []
    # 子点专属的错误只影响覆盖：<0.6 的更新落在子点上，不进主题的稳定值；
    # 子点上的好讲解（≥0.6）仍记到主题上，主题分照常能涨。
    for u in updates:
        if u.get("node_id") not in children or u["score"] >= 0.6:
            u["node_id"] = user_node
    # 本轮跌破降级前的稳定值（哪怕新分数还在 0.6）→ 房间先追问这一维
    regressed = [
        u["dimension"] for u in updates
        if prior_stable.get(u["dimension"]) is not None
        and u["score"] < prior_stable[u["dimension"]]
    ]

    for u in updates:
        db.add(FeynmanRubricEvidence(
            topic_id=topic_id,
            message_id=user_msg.id,
            node_id=u["node_id"],
            dimension=u["dimension"],
            score=u["score"],
            evidence=json.dumps(u["evidence"], ensure_ascii=False),
            judge_reason=u["judge_reason"],
            missing=json.dumps(u["missing"], ensure_ascii=False),
            follow_up=json.dumps(u["follow_up"], ensure_ascii=False),
            confidence=u["confidence"],
            rubric_version=rubric.RUBRIC_VERSION,
        ))

    # 覆盖清单只增不减：讲清过一次就算覆盖，不因为后来没提又变灰。
    # 提及清单同样只增，但一旦某个子点讲清了，就把它从提及里移走。
    all_covered = set()
    if topic.covered_points:
        try:
            all_covered = {str(x) for x in (json.loads(topic.covered_points) or []) if x}
        except Exception:
            all_covered = set()
    all_covered.update(c["node_id"] for c in covered_children)

    all_mentioned = set()
    if topic.mentioned_points:
        try:
            all_mentioned = {str(x) for x in (json.loads(topic.mentioned_points) or []) if x}
        except Exception:
            all_mentioned = set()
    all_mentioned.update(m["node_id"] for m in mentioned_children)
    all_mentioned -= all_covered

    topic.covered_points = json.dumps(sorted(all_covered), ensure_ascii=False) if all_covered else None
    topic.mentioned_points = json.dumps(sorted(all_mentioned), ensure_ascii=False) if all_mentioned else None
    topic.pending_terms = json.dumps(pending_all, ensure_ascii=False) if pending_all else None
    coverage = rubric.coverage_ratio(children, all_covered)

    # 讲到子点就覆盖技能上的自评：覆盖=2（能讲清），只提及没讲清=1（听过）。
    # 没讲到的节点不更新；已覆盖过的不会被这一轮的「提及」降级。
    skill = (await db.execute(
        select(Skill).where(Skill.id == topic.skill_id, Skill.user_id == user.id)
    )).scalar_one_or_none()
    if skill is not None:
        try:
            ratings = json.loads(skill.self_assessment) if skill.self_assessment else {}
        except Exception:
            ratings = {}
        if not isinstance(ratings, dict):
            ratings = {}
        for child in covered_children:
            ratings[child["node_id"]] = 2
        for child in mentioned_children:
            if child["node_id"] not in all_covered:
                ratings[child["node_id"]] = 1
        skill.self_assessment = json.dumps(ratings, ensure_ascii=False) if ratings else None

    # 薄弱点累计（进 PPT 报告）
    if updates:
        wp = json.loads(topic.weak_points) if topic.weak_points else []
        for u in updates:
            for item in u["missing"]:
                if item not in wp:
                    wp.append(item)
        topic.weak_points = json.dumps(wp[-50:], ensure_ascii=False) if wp else None

    # 问题跟踪：本轮诊断干净（有更新、无术语问题、无缺口）→ 自动解决未解决问题。
    # 诊断没跑成（degraded）不算零卡点 —— 否则 AI 一挂就把未解决问题全清了
    clean_round = bool(updates) and not degraded and not term_issues and not any(
        u["missing"] for u in updates
    )
    if clean_round:
        await _resolve_all_open(topic_id, db)

    topic.updated_at = func.now()
    await db.commit()

    # 稳定值在写库后现算（降级立即、升级连续两次）；房间级动作由代码定
    all_evidence = await _load_evidence(topic_id, db)
    by_dim: dict[str, list] = {}
    for e in all_evidence:
        if e.node_id == user_node:
            by_dim.setdefault(e.dimension, []).append(e)
    stable = rubric.stable_scores(by_dim)

    # 准确性 ≤0.6 自动记进问题框；但首次低分只触发保级提问，不建项。
    # 只有落在主题上的准确性更新才算；子点错误只走黄框。
    # 下一次这一维仍然低（= 保级失败）才落问题单；回到 0.9 自动解决。
    prior_acc = prior_stable.get("accuracy")
    new_acc = stable.get("accuracy")
    accuracy_update = next((u for u in updates if u["dimension"] == "accuracy"), None)
    topic_accuracy_update = (
        accuracy_update
        if accuracy_update and accuracy_update["node_id"] == user_node
        else None
    )
    if topic_accuracy_update:
        # 卡点内容 = 主题摘要（诊断器给的 summary，退回 missing / judge_reason），不用用户原话
        summary = (topic_accuracy_update.get("summary") or "").strip()
        detail = (
            next((m for m in (topic_accuracy_update.get("missing") or []) if m), "")
            or (topic_accuracy_update.get("judge_reason") or "")
        )
        note = rubric.accuracy_problem_note(new_acc, prior_acc, summary, detail)
        auto_problems = await _open_auto_problems(topic_id, db)
        accuracy_problem = next(
            (p for p in auto_problems if p.dimension == "accuracy"),
            None,
        )
        prior_acc_rows = prior_by_dim.get("accuracy") or []
        last_prior = prior_acc_rows[-1].score if prior_acc_rows else None
        if new_acc is not None and new_acc >= 0.9:
            if accuracy_problem:
                accuracy_problem.status = "resolved"
                accuracy_problem.resolved_at = func.now()
        elif note and (
            accuracy_problem is not None
            or (last_prior is not None and last_prior <= 0.6)
        ):
            if accuracy_problem:
                accuracy_problem.content = note
            else:
                db.add(FeynmanProblem(
                    topic_id=topic_id, content=note, source="rubric",
                    node_id=user_node, dimension="accuracy", status="open",
                ))
    await db.commit()

    # 候选追问全部写进问题队列：房间不再一句接一句追着问，由用户自己挑着回答
    await _enqueue_questions(topic_id, updates, db)

    # 回应看本轮：降级可以挂起，但讲错了这一轮仍要指出并追问。
    # 稳定值只负责图谱分，不替本轮回复选动作。
    action_scores = dict(stable)
    for u in updates:
        action_scores[u["dimension"]] = u["score"]
    action, focus_dimension = rubric.select_action(
        action_scores, term_issues, previous_actions, pending_for_node, regressed
    )
    # 队首术语这轮被问一次；问满上限还没讲清的，下一轮合并时出队
    if action == "term_decompress" and pending_for_node:
        pending_for_node[0]["asked"] = int(pending_for_node[0].get("asked") or 0) + 1
        topic.pending_terms = json.dumps(pending_all, ensure_ascii=False) if pending_all else None
        await db.commit()
    focus_terms = [t["term"] for t in pending_for_node] if action == "term_decompress" else None
    hard_error = any(
        u["dimension"] == "accuracy" and u["score"] <= 0.3 for u in updates
    )
    ready = rubric.is_ready(stable)
    # 维度齐全后，房间的追问目标从「维度」转到还没覆盖的第三层子点
    uncovered_children = [
        {
            "id": p["id"],
            "title": p.get("title", ""),
            "state": "mentioned" if p["id"] in all_mentioned else "none",
        }
        for p in points
        if p.get("parent_id") == user_node and p["id"] not in all_covered
    ] if ready else []
    # 先追「只提到没讲清」的子点，再开完全没碰过的
    uncovered_children.sort(key=lambda c: 0 if c["state"] == "mentioned" else 1)

    async def event_stream():
        yield f"data: {json.dumps({'type': 'diagnosis', 'action': action, 'focus_dimension': focus_dimension, 'node_id': user_node, 'dimensions': updates, 'term_issues': term_issues, 'hard_error': hard_error, 'ready': ready, 'covered_children': covered_children, 'mentioned_children': mentioned_children, 'coverage': coverage, 'degraded': degraded}, ensure_ascii=False)}\n\n"
        if reflection.get("praise") or reflection.get("listen"):
            yield f"data: {json.dumps({'type': 'reflection', **reflection}, ensure_ascii=False)}\n\n"

        full = ""
        try:
            async for chunk in feynman_service.feynman_room_stream(
                topic.name, history, action, focus_dimension, updates, term_issues, degraded,
                uncovered_children=uncovered_children, pending_terms=focus_terms,
            ):
                parsed = json.loads(chunk)
                text = parsed.get("content", "")
                done = parsed.get("done", False)
                if text:
                    full += text
                    yield f"data: {json.dumps({'type': 'response', 'content': text, 'done': False}, ensure_ascii=False)}\n\n"
                if done:
                    break
        except Exception:
            full = "（房间暂时回应不了，请稍后再试）"
            yield f"data: {json.dumps({'type': 'response', 'content': full, 'done': False}, ensure_ascii=False)}\n\n"

        if not full.strip():
            full = "（房间这轮没有回应，请再讲一遍或稍后再试。）"
            yield f"data: {json.dumps({'type': 'response', 'content': full, 'done': False}, ensure_ascii=False)}\n\n"

        if full.strip():
            ai_msg = FeynmanMessage(topic_id=topic_id, role="ai", content=full, level=None, action=action)
            db.add(ai_msg)
            await db.commit()

        yield f"data: {json.dumps({'type': 'done', 'done': True, 'action': action, 'focus_dimension': focus_dimension, 'ready': ready, 'degraded': degraded}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


# ─── 问题跟踪 ──────────────────────────────────────────
@router.put("/topics/{topic_id}/questions/{question_id}")
async def set_question_status(
    topic_id: int, question_id: int, data: QuestionStatusRequest,
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    """问题队列：标记已解决 / 重新打开（忽略走 DELETE，直接从队列删除）。"""
    await _load_topic(topic_id, db, user.id)
    if data.status not in {"open", "resolved"}:
        raise HTTPException(status_code=422, detail="未知的问题状态")
    q = (await db.execute(
        select(FeynmanQuestion).where(
            FeynmanQuestion.id == question_id,
            FeynmanQuestion.topic_id == topic_id,
        )
    )).scalar_one_or_none()
    if not q:
        raise HTTPException(status_code=404, detail="问题不存在")
    q.status = data.status
    await db.commit()
    await db.refresh(q)
    return _question_to_dict(q)


@router.delete("/topics/{topic_id}/questions/{question_id}", status_code=204)
async def delete_question(
    topic_id: int, question_id: int,
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    """忽略 = 直接从队列删除（不保留 ignored 状态）。"""
    await _load_topic(topic_id, db, user.id)
    q = (await db.execute(
        select(FeynmanQuestion).where(
            FeynmanQuestion.id == question_id,
            FeynmanQuestion.topic_id == topic_id,
        )
    )).scalar_one_or_none()
    if not q:
        raise HTTPException(status_code=404, detail="问题不存在")
    await db.delete(q)
    await db.commit()


@router.post("/topics/{topic_id}/problems", response_model=FeynmanProblemResponse, status_code=201)
async def create_problem(
    topic_id: int, data: CreateProblemRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """手动记录一条讲解卡点（AI 不自动收录，只提示）"""
    topic = await _load_topic(topic_id, db, user.id)
    content = data.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="问题不能为空")

    allowed = {p["id"] for p in _points_of(topic) if p.get("id")}
    node_id = data.node_id if data.node_id in allowed else None
    problem = FeynmanProblem(
        topic_id=topic_id, content=content, source="manual",
        node_id=node_id, dimension="", status="open",
    )
    db.add(problem)
    await db.commit()
    await db.refresh(problem)
    return FeynmanProblemResponse(**_problem_to_dict(problem))


@router.put("/topics/{topic_id}/problems/{problem_id}", response_model=FeynmanProblemResponse)
async def update_problem(
    topic_id: int, problem_id: int, data: UpdateProblemRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """标记解决 / 重开"""
    await _load_topic(topic_id, db, user.id)
    result = await db.execute(
        select(FeynmanProblem).where(FeynmanProblem.id == problem_id, FeynmanProblem.topic_id == topic_id)
    )
    problem = result.scalar_one_or_none()
    if not problem:
        raise HTTPException(status_code=404, detail="问题不存在")

    status = data.status.strip()
    if status not in ("open", "resolved"):
        raise HTTPException(status_code=400, detail="status 仅支持 open / resolved")

    problem.status = status
    problem.resolved_at = func.now() if status == "resolved" else None
    await db.commit()
    await db.refresh(problem)
    return FeynmanProblemResponse(**_problem_to_dict(problem))


# ─── 生成 PPT 报告 ──────────────────────────────────────
@router.post("/topics/{topic_id}/report")
async def generate_report(
    topic_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    topic = await _load_topic(topic_id, db, user.id)
    messages = [_msg_to_dict(m) for m in await _load_messages(topic_id, db)]
    evidence = await _load_evidence(topic_id, db)
    top_evidence = _top_evidence_of(topic, evidence)

    weak = json.loads(topic.weak_points) if topic.weak_points else []
    weak = list(dict.fromkeys(weak + rubric.weak_points(top_evidence)))[:12]
    report = await feynman_service.generate_report_slides(
        topic.name,
        [{"role": m["role"], "content": m["content"]} for m in messages],
        weak,
        rubric.profile_text(top_evidence),
    )

    tmpdir = tempfile.gettempdir()
    out_path = os.path.join(tmpdir, f"feynman_report_{topic.id}.pptx")
    feynman_service.build_pptx(report, out_path)

    topic.learning_summary = json.dumps(report, ensure_ascii=False)
    topic.status = "completed"
    await db.commit()

    return FileResponse(
        out_path,
        media_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        filename=f"{topic.name}-费曼学习报告.pptx",
    )


# ─── 删除房间 ───────────────────────────────────────────
@router.delete("/topics/{topic_id}")
async def delete_topic(
    topic_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    topic = await _load_topic(topic_id, db, user.id)
    await db.delete(topic)
    await db.commit()
    return {"ok": True}
