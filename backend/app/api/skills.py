import asyncio
import json
import logging

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import select, delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user, owned_or_404
from app.config import settings
from app.database.connection import get_db
from app.models.skill import Skill, LearningResource, InterviewQuestion, SkillNote, SkillAnnotation
from app.models.ai_cache import AiCache
from app.models.feynman import FeynmanRubricEvidence, FeynmanTopic
from app.models.user import User
from app.schemas.skill import (
    SkillCreate, SkillUpdate, SkillResponse,
    SkillBulkRequest, SkillBulkResponse,
    LearningResourceCreate, LearningResourceUpdate, LearningResourceResponse,
    InterviewQuestionCreate, InterviewQuestionUpdate, InterviewQuestionResponse,
    SkillNoteUpsert, SkillNoteResponse, NoteChatRequest, NoteTopicRequest,
    SkillAnnotationsUpsert,
    UnitProgressUpdate, UnitProgressResponse,
)
from app.services.truth_sync import BULK_SYNC_LIMIT, sync_skill_questions
from app.services import quota
from app.services.ai_service import (
    generate_learning_plan, generate_knowledge_graph,
    notes_chat_stream, summarize_question_topic, _find_nodes, _render_graph_for_prompt,
)
from app.services.scoring import compute_scores
from app.services import rubric

router = APIRouter(prefix="/api/skills", tags=["skills"])
logger = logging.getLogger(__name__)


def normalize_skill_name(name: str) -> str:
    """查重用的归一化名：去首尾/多余空白 + 大小写不敏感（「React 」「react」是同一条）"""
    return " ".join((name or "").split()).lower()


async def _ensure_unique_name(
    db: AsyncSession, user_id: int, name: str, exclude_id: int | None = None,
) -> None:
    """创建与改名共用的查重规则；exclude_id = 改名时不跟自己比。
    查重只在本人的技能里做 —— 两个用户可以各自有「React」。"""
    query = select(Skill.name).where(Skill.user_id == user_id)
    if exclude_id is not None:
        query = query.where(Skill.id != exclude_id)
    existing = {normalize_skill_name(n) for (n,) in (await db.execute(query)).all()}
    if normalize_skill_name(name) in existing:
        raise HTTPException(status_code=409, detail=f"技能库里已有「{name}」，不能重复添加")


@router.post("", response_model=SkillResponse, status_code=201)
async def create_skill(
    data: SkillCreate, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    # 技能不允许重复：手建、JD 导入、批量导入都走这个端点，在这里拦一次就全覆盖。
    await _ensure_unique_name(db, user.id, data.name)
    await quota.enforce(db, user, "skill")

    skill = Skill(user_id=user.id, **data.model_dump())
    db.add(skill)
    await db.commit()
    await db.refresh(skill)
    if settings.truth_sync_enabled:
        asyncio.create_task(sync_skill_questions(user.id, skill.id, skill.name))
    return skill


@router.post("/bulk", response_model=SkillBulkResponse)
async def bulk_import_skills(
    data: SkillBulkRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """JD 技术栈一键导入。已有的跳过而不是 409 —— 批量场景让整批失败太钝。

    同一套查重规则（normalize_skill_name），批内也去重：勾了「React / react」只建一条。
    """
    existing = {
        normalize_skill_name(n) for (n,) in
        (await db.execute(select(Skill.name).where(Skill.user_id == user.id))).all()
    }
    created: list[str] = []
    skipped: list[str] = []
    created_skills: list[Skill] = []
    for item in data.items:
        key = normalize_skill_name(item.name)
        if key in existing:
            skipped.append(item.name)
            continue
        existing.add(key)
        skill = Skill(user_id=user.id, **item.model_dump())
        db.add(skill)
        created_skills.append(skill)
        created.append(item.name)
    if created:
        await quota.enforce(db, user, "skill", amount=len(created))
        await db.commit()
        if settings.truth_sync_enabled:
            # 一次最多新加载 5 个技能的题；缓存命中的技能本来就不花 AI。
            for skill in created_skills[:BULK_SYNC_LIMIT]:
                asyncio.create_task(sync_skill_questions(user.id, skill.id, skill.name))
    return {"created": created, "skipped": skipped}


@router.post("/{skill_id}/sync-questions", status_code=202)
async def sync_skill_questions_endpoint(
    skill_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """手动补题：批量导入只自动跑前 5 个，其余由用户点按钮触发。后台跑，不阻塞。"""
    skill = await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    if not settings.truth_sync_enabled:
        raise HTTPException(status_code=503, detail="面试题同步暂时关闭")
    left = await quota.remaining(db, user, "truth_ai")
    if left == 0:
        raise HTTPException(
            status_code=403,
            detail="体验版面试题 AI 生成额度已用完，输入 CDK 兑换码可继续",
        )
    asyncio.create_task(sync_skill_questions(user.id, skill.id, skill.name))
    return {"status": "started"}


@router.get("", response_model=list[SkillResponse])
async def list_skills(
    category: str = "", db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    query = select(Skill).where(Skill.user_id == user.id).order_by(Skill.created_at.desc())
    if category:
        query = query.where(Skill.category == category)
    result = await db.execute(query)
    skills = result.scalars().all()
    # 卡片正面要覆盖率（设计 4.1），展开才 GET /graph 来不及 —— 列表时现算附上。
    # 证据一次性预取（3 条 SQL），别在循环里按技能各查一遍
    pre = await _preload_evidence(db, user.id)
    return [await _resp_with_summary(s, db, user.id, pre) for s in skills]


@router.put("/{skill_id}", response_model=SkillResponse)
async def update_skill(
    skill_id: int, data: SkillUpdate, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    skill = await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")

    fields = data.model_dump(exclude_unset=True)
    if "name" in fields:
        await _ensure_unique_name(db, user.id, fields["name"], exclude_id=skill_id)
    for key, value in fields.items():
        setattr(skill, key, value)

    await db.commit()
    await db.refresh(skill)
    return await _resp_with_summary(skill, db, user.id)


@router.delete("/{skill_id}", status_code=204)
async def delete_skill(
    skill_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    skill = await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    await db.delete(skill)
    await db.commit()


@router.get("/{skill_id}/resources", response_model=list[LearningResourceResponse])
async def list_resources(
    skill_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    result = await db.execute(
        select(LearningResource).where(LearningResource.skill_id == skill_id)
    )
    return result.scalars().all()


@router.post("/{skill_id}/resources", response_model=LearningResourceResponse, status_code=201)
async def create_resource(
    skill_id: int, data: LearningResourceCreate, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    resource = LearningResource(skill_id=skill_id, **data.model_dump())
    db.add(resource)
    await db.commit()
    await db.refresh(resource)
    return resource


@router.put("/{skill_id}/resources/{resource_id}", response_model=LearningResourceResponse)
async def update_resource(
    skill_id: int, resource_id: int, data: LearningResourceUpdate,
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    result = await db.execute(
        select(LearningResource).where(
            LearningResource.id == resource_id,
            LearningResource.skill_id == skill_id,
        )
    )
    resource = result.scalar_one_or_none()
    if not resource:
        raise HTTPException(status_code=404, detail="资源不存在")
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(resource, key, value)
    await db.commit()
    await db.refresh(resource)
    return resource


@router.delete("/{skill_id}/resources/{resource_id}", status_code=204)
async def delete_resource(
    skill_id: int, resource_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    result = await db.execute(
        delete(LearningResource).where(
            LearningResource.id == resource_id,
            LearningResource.skill_id == skill_id,
        )
    )
    if result.rowcount == 0:
        raise HTTPException(status_code=404, detail="资源不存在")
    await db.commit()


@router.get("/{skill_id}/notes", response_model=list[SkillNoteResponse])
async def list_notes(
    skill_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """一个技能的全部笔记。笔记是自动保存的、没有提交按钮，服务端拿不到原文就做不了复盘（⑤）"""
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    result = await db.execute(select(SkillNote).where(SkillNote.skill_id == skill_id))
    return result.scalars().all()


@router.put("/{skill_id}/notes", response_model=SkillNoteResponse)
async def upsert_note(
    skill_id: int, data: SkillNoteUpsert, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """PUT 覆盖而非 POST 追加：同一块图谱内容只该有一条笔记（自动保存，每次覆盖前一版）"""
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    result = await db.execute(
        select(SkillNote).where(SkillNote.skill_id == skill_id, SkillNote.unit_key == data.unit_key)
    )
    note = result.scalar_one_or_none()
    if note:
        # None = 这次没带这个字段，保留原值（Cornell 和便签各自自动保存，互不覆盖）
        if data.cornell is not None:
            note.cornell = data.cornell
        if data.sticky is not None:
            note.sticky = data.sticky
    else:
        note = SkillNote(
            skill_id=skill_id, unit_key=data.unit_key,
            cornell=data.cornell or "", sticky=data.sticky or "",
        )
        db.add(note)
    await db.commit()
    await db.refresh(note)
    return note


@router.get("/favorites/annotations")
async def list_favorite_annotations(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """当前用户收藏过的便签 / 问一问主题（跨技能汇总）。items 仍是原样 JSON，按 favorite 字段筛。"""
    result = await db.execute(
        select(SkillAnnotation, Skill.name)
        .join(Skill, Skill.id == SkillAnnotation.skill_id)
        .where(Skill.user_id == user.id)
    )
    favorites = []
    for row, skill_name in result.all():
        try:
            items = json.loads(row.items) if row.items else []
        except (TypeError, ValueError):
            continue
        if not isinstance(items, list):
            continue
        for it in items:
            if not isinstance(it, dict) or not it.get("favorite") or not it.get("id"):
                continue
            messages = it.get("messages") if isinstance(it.get("messages"), list) else []
            question = next(
                (m.get("content", "") for m in messages if isinstance(m, dict) and m.get("role") == "user"),
                "",
            )
            answer = next(
                (m.get("content", "") for m in reversed(messages)
                 if isinstance(m, dict) and m.get("role") == "ai" and m.get("content")),
                "",
            )
            favorites.append({
                "skill_id": row.skill_id,
                "skill_name": skill_name,
                "unit_key": row.unit_key,
                "id": it["id"],
                "title": it.get("title") or "未命名",
                "question": question,
                "answer": answer,
                "created_at": it.get("createdAt") or 0,
            })
    favorites.sort(key=lambda x: x["created_at"], reverse=True)
    return favorites


@router.get("/{skill_id}/annotations")
async def get_annotations(
    skill_id: int, unit_key: str, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """一个单元整棵便签树。unit_key 与 skill_notes 同一约定（节点 id 逗号连接 / "step{n}"）"""
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    result = await db.execute(
        select(SkillAnnotation).where(
            SkillAnnotation.skill_id == skill_id, SkillAnnotation.unit_key == unit_key
        )
    )
    row = result.scalar_one_or_none()
    items = json.loads(row.items) if row and row.items else []
    return {"unit_key": unit_key, "items": items}


@router.put("/{skill_id}/annotations")
async def upsert_annotations(
    skill_id: int, data: SkillAnnotationsUpsert, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """整棵便签树覆盖写。便签里带着 AI 回答全文，前端只在流式结束后落盘"""
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    result = await db.execute(
        select(SkillAnnotation).where(
            SkillAnnotation.skill_id == skill_id, SkillAnnotation.unit_key == data.unit_key
        )
    )
    payload = json.dumps(data.items, ensure_ascii=False)
    row = result.scalar_one_or_none()
    if row:
        row.items = payload
    else:
        db.add(SkillAnnotation(skill_id=skill_id, unit_key=data.unit_key, items=payload))
    await db.commit()
    return {"unit_key": data.unit_key, "items": data.items}


def _completed_units(skill: Skill) -> list[str]:
    try:
        value = json.loads(skill.completed_units or "[]")
        return [str(v) for v in value] if isinstance(value, list) else []
    except (TypeError, ValueError):
        return []


@router.get("/{skill_id}/progress", response_model=UnitProgressResponse)
async def get_progress(
    skill_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    skill = await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    return UnitProgressResponse(completed_units=_completed_units(skill))


@router.put("/{skill_id}/progress", response_model=UnitProgressResponse)
async def set_progress(
    skill_id: int, data: UnitProgressUpdate, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """勾选 / 取消勾选一个学习单元。unit_key 与笔记同一套约定（节点 id / "step{n}"）。"""
    skill = await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    units = _completed_units(skill)
    if data.completed and data.unit_key not in units:
        units.append(data.unit_key)
    elif not data.completed and data.unit_key in units:
        units.remove(data.unit_key)
    skill.completed_units = json.dumps(units, ensure_ascii=False)
    await db.commit()
    return UnitProgressResponse(completed_units=units)


# 答疑语境里带几条「深入讲解」：按最近更新取、总字数封顶。
# 这是固定量、每轮重拼不累积（对话历史另有 _CHAT_HISTORY_LIMIT 上限），不会越聊越大。
_CHAT_TOPIC_LIMIT = 6
_CHAT_TOPIC_CHARS = 8000


async def _unit_context(
    db: AsyncSession, user_id: int, skill: Skill, unit_key: str,
) -> tuple[str, str, str]:
    """返回 (这块已生成的讲解, 掌握要求, 这块深入讲解过的知识点)。
    找不到就给空串 —— 答疑照样能答，只是少几条语境。

    讲解缓存在 ai_cache，键是 `explain_v2__{skill}__step{n}`（老数据是 `explain__…`）。
    unit_key 是节点 id 拼接，先从学习计划把步骤号反查出来。
    """
    if not skill.learning_plan:
        return "", "", ""
    try:
        plan = json.loads(skill.learning_plan)
    except Exception:
        return "", "", ""
    level = str(plan.get("required_level") or "")
    steps = plan.get("steps") or []
    step = next((s for s in steps if ",".join(s.get("node_ids") or []) == unit_key), None)
    if not step:
        return "", level, ""
    explanation = ""
    for key in (
        f"explain_v2__{skill.id}__step{step.get('step')}",
        f"explain__{skill.id}__step{step.get('step')}",
    ):
        value = (await db.execute(
            select(AiCache.value).where(AiCache.user_id == user_id, AiCache.cache_key == key)
        )).scalar_one_or_none()
        if value:
            explanation = value
            break

    # 深入讲解：同一单元下每个子点一条（键尾就是子点标题）。降级文案不算语境
    prefix = f"topic_v2__{skill.id}__step{step.get('step')}__"
    rows = (await db.execute(
        select(AiCache.cache_key, AiCache.value)
        .where(AiCache.user_id == user_id, AiCache.cache_key.startswith(prefix))
        .order_by(AiCache.updated_at.desc())
        .limit(_CHAT_TOPIC_LIMIT)
    )).all()
    parts: list[str] = []
    used = 0
    for key, value in rows:
        if not value or any(m in value for m in ("AI 服务未配置", "AI 服务暂不可用", "AI 暂不可用")):
            continue
        title = key[len(prefix):]
        piece = f"### {title}\n{value}"
        if used + len(piece) > _CHAT_TOPIC_CHARS:
            piece = piece[: max(0, _CHAT_TOPIC_CHARS - used)].rstrip()
            if piece:
                parts.append(piece)
            break
        parts.append(piece)
        used += len(piece)
    return explanation, level, "\n\n".join(parts)


@router.post("/{skill_id}/notes/chat")
async def chat_note(
    skill_id: int, data: NoteChatRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """学习答疑（原「问一问」，2026-11-13 改）：纯问答，不读用户笔记。

    语境 = 技能备注 + 这块图谱 + 这块已生成的 AI 讲解 + 这块深入讲解过的知识点（2026-11-16）。
    服务端无状态，不落库。内容边界取这块图谱（unit_key 就是节点 id）；老计划 `step{n}`
    没有图谱，按技能整体聊。
    """
    skill = await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")

    # 图谱是 Text 列存的 {nodes, degraded, issues} JSON 串（同 ai.py 取块那条），不是 JSON 列
    block: list = []
    if skill.knowledge_graph:
        try:
            block = _find_nodes(json.loads(skill.knowledge_graph)["nodes"], set(data.unit_key.split(",")))
        except Exception as e:
            logger.warning(f"答疑取图谱块失败，按无块降级: {e}")

    explanation, level, topics_context = await _unit_context(db, user.id, skill, data.unit_key)

    async def event_stream():
        # 服务层只吐裸 JSON，SSE 帧由路由层包（同 feynman）
        async for chunk in notes_chat_stream(
            skill.name, skill.notes or "", explanation,
            _render_graph_for_prompt(block) if block else "",
            [m.model_dump() for m in data.messages],
            level, topics_context,
            focus_text=data.focus_text, ancestors=data.ancestors,
        ):
            yield f"data: {chunk}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/{skill_id}/notes/topic")
async def summarize_topic(
    skill_id: int, data: NoteTopicRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """把一条提问收敛成短主题，做右侧书签标签。AI 失败退回截断的问题，不阻断。"""
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    topic = await summarize_question_topic(data.question, data.focus_text)
    return {"topic": topic}


@router.get("/{skill_id}/questions", response_model=list[InterviewQuestionResponse])
async def list_questions(
    skill_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    result = await db.execute(
        select(InterviewQuestion).where(InterviewQuestion.skill_id == skill_id)
    )
    return result.scalars().all()


@router.post("/{skill_id}/questions", response_model=InterviewQuestionResponse, status_code=201)
async def create_question(
    skill_id: int, data: InterviewQuestionCreate, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    question = InterviewQuestion(skill_id=skill_id, **data.model_dump())
    db.add(question)
    await db.commit()
    await db.refresh(question)
    return question


@router.put("/{skill_id}/questions/{question_id}", response_model=InterviewQuestionResponse)
async def update_question(
    skill_id: int, question_id: int, data: InterviewQuestionUpdate,
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    result = await db.execute(
        select(InterviewQuestion).where(
            InterviewQuestion.id == question_id,
            InterviewQuestion.skill_id == skill_id,
        )
    )
    question = result.scalar_one_or_none()
    if not question:
        raise HTTPException(status_code=404, detail="面试题不存在")
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(question, key, value)
    await db.commit()
    await db.refresh(question)
    return question


@router.delete("/{skill_id}/questions/{question_id}", status_code=204)
async def delete_question(
    skill_id: int, question_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    result = await db.execute(
        delete(InterviewQuestion).where(
            InterviewQuestion.id == question_id,
            InterviewQuestion.skill_id == skill_id,
        )
    )
    if result.rowcount == 0:
        raise HTTPException(status_code=404, detail="面试题不存在")
    await db.commit()


async def _covered_points(db: AsyncSession, skill_id: int, user_id: int) -> set[str]:
    """费曼房间里累计标绿的第三层子点（按技能合并所有房间）。"""
    result = await db.execute(
        select(FeynmanTopic.covered_points).where(
            FeynmanTopic.user_id == user_id,
            FeynmanTopic.skill_id == skill_id,
            FeynmanTopic.covered_points.isnot(None),
        )
    )
    covered: set[str] = set()
    for (raw,) in result.all():
        try:
            covered.update(str(x) for x in (json.loads(raw) or []) if x)
        except Exception:
            continue
    return covered


def _top_children(nodes: list) -> dict[str, list[str]]:
    """{顶层主题 id: [直接子点 id]}；更深的节点不参与评分与覆盖。"""
    out: dict[str, list[str]] = {}
    for n in nodes or []:
        if not isinstance(n, dict) or not n.get("id"):
            continue
        out[n["id"]] = [
            c["id"] for c in (n.get("children") or [])
            if isinstance(c, dict) and c.get("id")
        ]
    return out


def _self_assessment_of(skill: Skill) -> dict[str, int]:
    """{第三层子点 id: 0|1|2}；坏数据当没填过，不让一列脏 JSON 拖垮整个工作台。"""
    if not skill.self_assessment:
        return {}
    try:
        data = json.loads(skill.self_assessment)
    except Exception:
        return {}
    if not isinstance(data, dict):
        return {}
    return {
        str(k): v for k, v in data.items()
        if isinstance(v, int) and v in (0, 1, 2)
    }


async def _preload_evidence(db: AsyncSession, user_id: int) -> dict:
    """列表页用：一次取该用户**全部**费曼证据，按 skill_id 分桶。

    不进分桶的话，`list_skills` 会按技能各查两次（13 个技能 = 26 次 SQL）。
    两条查询解决。答题证据 2026-11-12 已停用（出题入口全下线）。
    """
    covered: dict[int, set[str]] = {}
    topics = (await db.execute(
        select(FeynmanTopic.skill_id, FeynmanTopic.covered_points).where(
            FeynmanTopic.user_id == user_id,
            FeynmanTopic.covered_points.isnot(None),
        )
    )).all()
    for sid, raw in topics:
        if sid is None:
            continue
        try:
            covered.setdefault(sid, set()).update(str(x) for x in (json.loads(raw) or []) if x)
        except Exception:
            continue

    feynman: dict[int, dict[str, dict[str, list]]] = {}
    ev_rows = (await db.execute(
        select(FeynmanTopic.skill_id, FeynmanRubricEvidence)
        .join(FeynmanTopic, FeynmanTopic.id == FeynmanRubricEvidence.topic_id)
        .where(
            FeynmanTopic.user_id == user_id,
            FeynmanRubricEvidence.node_id.isnot(None),
        )
        .order_by(FeynmanRubricEvidence.id)
    )).all()
    for sid, row in ev_rows:
        if sid is None:
            continue
        feynman.setdefault(sid, {}).setdefault(row.node_id, {}).setdefault(row.dimension, []).append(row)

    return {"covered": covered, "feynman": feynman}


async def _node_evidence(
    db: AsyncSession, skill_id: int, user_id: int,
    children: dict[str, list[str]], covered: set[str],
    pre: dict | None = None,
) -> dict[str, dict[str, list[int]]]:
    """图谱证据：{顶层主题 id: {"feynman": [节点分]}}。

    单轮五维分数是证据，不是掌握度；只有顶层主题出分，第三层子点只做覆盖标记。
    五维齐全后按「准确性档位 × 覆盖率 − 其余四维扣分」现算。
    只取本人的房间 —— 别人的证据不能进你的图谱分。
    加新来源时在这里塞新桶，scoring.py 一行不用改。
    `pre` 传 `_preload_evidence` 的结果时不再查库（列表页批量算摘要）。
    """
    if pre is not None:
        by_node = pre["feynman"].get(skill_id, {})
    else:
        feynman_rows = (await db.execute(
            select(FeynmanRubricEvidence)
            .join(FeynmanTopic, FeynmanTopic.id == FeynmanRubricEvidence.topic_id)
            .where(
                FeynmanTopic.user_id == user_id,
                FeynmanTopic.skill_id == skill_id,
                FeynmanRubricEvidence.node_id.isnot(None),
            )
            .order_by(FeynmanRubricEvidence.id)
        )).scalars().all()
        by_node = {}
        for row in feynman_rows:
            by_node.setdefault(row.node_id, {}).setdefault(row.dimension, []).append(row)

    evidence: dict[str, dict[str, list[int]]] = {}
    for node_id, dims in by_node.items():
        if node_id not in children:  # 只有顶层主题出分
            continue
        state = rubric.node_state(dims, rubric.coverage_ratio(children[node_id], covered))
        if state["score"] is not None:
            evidence.setdefault(node_id, {}).setdefault("feynman", []).append(state["score"])
    return evidence


async def _graph_summary(
    skill: Skill, db: AsyncSession, user_id: int, pre: dict | None = None,
) -> dict | None:
    """卡片正面三件套（设计 4.1）：覆盖率 / 最低的一块 / 单元数。没图谱 → None。

    覆盖率按第三层子点算；没有子点的主题自己算一个覆盖单元（有直接证据即覆盖）。
    跟 GET /graph 同一套算分（scoring.py），所以卡片和展开的数字永远一致。

    两个数：`tested` = 费曼已验证（只认客观证据）；`mastered` = 已掌握
    （费曼覆盖 或 自评「能讲清」）。自评要算进 mastered，否则用户评完还是 0。
    """
    if not skill.knowledge_graph:
        return None
    try:
        nodes = json.loads(skill.knowledge_graph)["nodes"]
    except Exception as e:
        logger.warning(f"技能 {skill.id} 图谱解析失败，卡片摘要按未生成处理: {e}")
        return None
    children = _top_children(nodes)
    if pre is not None:
        covered = pre["covered"].get(skill.id, set())
    else:
        covered = await _covered_points(db, skill.id, user_id)
    scores = compute_scores(
        nodes, await _node_evidence(db, skill.id, user_id, children, covered, pre), covered,
    )
    ratings = _self_assessment_of(skill)

    # 2026-11-12：分母按**已自测**的子点算 —— 没自测的既不算掌握也不算没掌握，
    # 只是「还没评」。费曼讲到的子点服务端会写回 self_assessment，天然在集合里。
    assessed = tested = mastered = 0
    total_all = 0
    for topic_id, kids in children.items():
        if kids:
            total_all += len(kids)
            for kid in kids:
                is_cov = bool((scores.get(kid) or {}).get("covered"))
                rated = kid in ratings
                if not (is_cov or rated):
                    continue
                assessed += 1
                if is_cov:
                    tested += 1
                if is_cov or ratings.get(kid) == 2:
                    mastered += 1
        else:
            total_all += 1
            if (scores.get(topic_id) or {}).get("own"):
                assessed += 1
                tested += 1
                mastered += 1

    def depth_of(ns: list) -> int:
        return 1 + max((depth_of(n.get("children") or []) for n in ns if isinstance(n, dict)), default=-1)

    scored_tops = [
        (n, scores[n["id"]]["score"])
        for n in nodes
        if isinstance(n, dict) and n.get("id") and (scores.get(n.get("id")) or {}).get("score") is not None
    ]
    lowest = min(scored_tops, key=lambda p: p[1]) if scored_tops else None

    units = 0
    next_unit = None
    done_units: list[int] = []
    if skill.learning_plan:
        try:
            steps = json.loads(skill.learning_plan).get("steps") or []
        except Exception:
            steps = []
        units = len(steps)
        # 当前该学哪个单元：第一个「还没全接触」且没勾完成的
        # 「接触」= 费曼覆盖 或 自评「听过 / 能讲清」（>=1）—— 只标过「听过」也算学过，
        # 否则用户标了一半、单元永远停在原地，「继续学习」会一直指向同一单元。
        done = set(_completed_units(skill))
        for st in steps:
            ids = st.get("node_ids") or []
            if not ids:
                continue
            step_no = st.get("step")
            if ",".join(ids) in done:
                if isinstance(step_no, int):
                    done_units.append(step_no)
                continue
            tot = got = 0
            for tid in ids:
                kids = children.get(tid) or []
                if kids:
                    tot += len(kids)
                    got += sum(
                        1 for k in kids
                        if (scores.get(k) or {}).get("covered") or (ratings.get(k) or 0) >= 1
                    )
                else:
                    tot += 1
                    if (scores.get(tid) or {}).get("own"):
                        got += 1
            if tot == 0 or got < tot:
                if next_unit is None:
                    next_unit = {"step": step_no, "title": st.get("title", "")}
            elif isinstance(step_no, int):
                done_units.append(step_no)

    sources = {
        scores[n["id"]]["source"]
        for n, _ in scored_tops
        if (scores.get(n["id"]) or {}).get("source")
    }
    source = next(iter(sources)) if len(sources) == 1 else ("mixed" if sources else None)
    evidence_count = sum(
        int((scores.get(n["id"]) or {}).get("source_count") or 0)
        for n, _ in scored_tops
    )

    return {
        "score": round(sum(s for _, s in scored_tops) / len(scored_tops)) if scored_tops else None,
        # 分数来源：只剩 feynman（掌握度）；mixed 是历史上多来源混合的老数据
        "source": source,
        "evidence_count": evidence_count,
        # tested = 费曼已验证；mastered = 已掌握（含自评）；total = **已自测**的子点数
        "tested": tested,
        "mastered": mastered,
        "total": assessed,
        # 图谱里一共有多少个子点（分母按已自测算，但页头「共 N 个知识点」要用这个）
        "total_all": total_all,
        "depth": depth_of(nodes),
        "units": units,
        "next_unit": next_unit,
        "done_units": done_units,
        "lowest": {
            "id": lowest[0]["id"], "title": lowest[0].get("title", ""), "score": lowest[1],
            "source": (scores.get(lowest[0]["id"]) or {}).get("source"),
        }
        if lowest
        else None,
    }


async def _resp_with_summary(
    skill: Skill, db: AsyncSession, user_id: int, pre: dict | None = None,
) -> dict:
    """SkillResponse + 现算的 graph_summary。update 后前端整对象替换 store，摘要丢了卡片就瞎了"""
    return {
        **SkillResponse.model_validate(skill).model_dump(),
        "graph_summary": await _graph_summary(skill, db, user_id, pre),
    }


@router.get("/{skill_id}/graph")
async def get_knowledge_graph(
    skill_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """读取知识图谱 + 分数。未生成返回 null（卡片据此显示「未生成图谱」）。

    只有顶层主题有分（scoring.py）；第三层子点只有 covered 标记，给图谱画绿点用。
    主题分 = 准确性档位 × 覆盖率 − 其余四维扣分，覆盖率也是它的一部分。
    """
    skill = await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    if not skill.knowledge_graph:
        return None
    data = json.loads(skill.knowledge_graph)
    children = _top_children(data["nodes"])
    covered = await _covered_points(db, skill_id, user.id)
    data["scores"] = compute_scores(
        data["nodes"],
        await _node_evidence(db, skill_id, user.id, children, covered),
        covered,
    )
    data["self_assessment"] = _self_assessment_of(skill)
    return data


class SelfAssessmentUpdate(BaseModel):
    ratings: dict[str, int]


@router.put("/{skill_id}/self-assessment")
async def update_self_assessment(
    skill_id: int, data: SelfAssessmentUpdate, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """第三层子点的熟悉度自评：0 没接触 / 1 听过 / 2 能讲清。只合并不覆盖未提交的节点。"""
    skill = await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")
    if not skill.knowledge_graph:
        raise HTTPException(status_code=409, detail="这个技能还没有知识图谱")
    valid = {
        kid
        for kids in _top_children(json.loads(skill.knowledge_graph)["nodes"]).values()
        for kid in kids
    }
    bad = [k for k, v in data.ratings.items() if k not in valid or v not in (0, 1, 2)]
    if bad:
        raise HTTPException(status_code=400, detail=f"无效的节点或档位：{bad[:3]}")
    ratings = _self_assessment_of(skill)
    ratings.update(data.ratings)
    skill.self_assessment = json.dumps(ratings, ensure_ascii=False) if ratings else None
    await db.commit()
    return {"ratings": ratings}


@router.post("/{skill_id}/graph")
async def create_knowledge_graph(
    skill_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """AI 生成并保存知识图谱（技能级，生成一次）。"""
    skill = await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")

    graph = await generate_knowledge_graph(skill.name, skill.notes or "")
    # 空图谱不落库：失败态不该污染持久化，重进页面仍是「未生成图谱」
    if graph["nodes"]:
        import json
        skill.knowledge_graph = json.dumps(graph, ensure_ascii=False)
        await db.commit()
    return graph


@router.get("/{skill_id}/learning-plan")
async def get_learning_plan(
    skill_id: int, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """获取技能的 AI 学习计划"""
    skill = await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")

    plan = skill.learning_plan or ""
    if plan:
        import json
        return json.loads(plan)
    return None


class LearningPlanRequest(BaseModel):
    required_level: str
    prior_understanding: str = ""


@router.post("/{skill_id}/learning-plan")
async def create_learning_plan(
    skill_id: int, data: LearningPlanRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """AI 生成并保存学习计划"""
    skill = await owned_or_404(db, Skill, skill_id, user.id, "技能不存在")

    # 结论 8：图谱先生成，学习计划据图切分。没图就没法切 —— 不能退回「凭空排计划」那套
    import json
    if not skill.knowledge_graph:
        raise HTTPException(status_code=409, detail="请先生成知识图谱，学习计划由图谱切分得出")
    graph = json.loads(skill.knowledge_graph)["nodes"]

    plan = await generate_learning_plan(skill.name, data.required_level, data.prior_understanding, graph)
    plan["prior_understanding"] = data.prior_understanding  # 随计划落库，供模拟用户评审读取学习者背景
    text = json.dumps(plan, ensure_ascii=False)
    # 降级内容（无 key / 服务不可用）不落库：失败态不该污染持久化，重进页面不再见到死计划
    if not any(m in text for m in ("AI 服务未配置", "AI 服务暂不可用", "AI 暂不可用")):
        skill.learning_plan = text
        await db.commit()
    return plan


# 已删除 POST /{skill_id}/proficiency-from-steps：
# 它把「康奈尔笔记字数启发式」当成自评写进 skill.proficiency，是假数据来源。
# 笔记完成度只在前端本地算分展示，不落库（见 design/2026-10-03 技能模块设计纪要 ①）。
#
# 另有 POST /{skill_id}/import（"从 JD 导入技能"，实际只改分类/来源）也被删除：
# 全仓零调用者，名字还容易和「新建技能」搞混 —— 导入技能走的就是 POST /api/skills。
