import json
import logging
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.auth import get_current_user, owned_or_404
from app.database.connection import get_db
from app.models.ai_cache import AiCache
from app.models.skill import Skill
from app.models.user import User
from app.services.ai_service import polish_resume, polish_resume_stream, generate_skill_questions, explain_topic, generate_cornell_prompts, _find_nodes, _render_graph_for_prompt

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/ai", tags=["ai"])


class PolishRequest(BaseModel):
    section_title: str
    content: str
    target_position: str = ""


class PolishResponse(BaseModel):
    result: str


class ExplainTopicRequest(BaseModel):
    skill_name: str
    step_title: str = ""
    step_description: str = ""
    topic: str = ""
    step_type: str = "concept"
    required_level: str = "了解"
    skill_id: int | None = None  # 查学习者背景（技能熟练度 + 现状理解）供模拟用户评审代入
    # 这个单元/知识点覆盖的图谱节点 id。单元概述传 step.node_ids（可多个，了解档会合并），
    # 深入讲解传单个子节点 id。服务端据此从技能图谱里取出那块当内容边界（结论 10）
    node_ids: list[str] = []


class CornellPromptsRequest(BaseModel):
    skill_name: str
    step_title: str = ""
    topics: list[str] | None = None
    required_level: str = "了解"


class SkillQuestionsRequest(BaseModel):
    tech_name: str
    category: str = ""
    required_level: str = "了解"


class SkillQuestionsResponse(BaseModel):
    questions: list[dict]


class CachePutRequest(BaseModel):
    key: str = Field(min_length=1, max_length=255)
    value: str


# ─── AI 结果缓存（讲解 / 线索 / 关键词 / JD 面试题） ─────────────
# key 由前端定义并带 skillId / 技术名；服务端只管按用户存取。

@router.get("/cache")
async def get_ai_cache(
    key: str = Query(min_length=1, max_length=255),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    value = (await db.execute(select(AiCache.value).where(
        AiCache.user_id == user.id, AiCache.cache_key == key,
    ))).scalar_one_or_none()
    return {"value": value}


@router.put("/cache", status_code=204)
async def put_ai_cache(
    data: CachePutRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if len(data.value) > 200_000:
        raise HTTPException(status_code=413, detail="缓存内容过大")
    row = (await db.execute(select(AiCache).where(
        AiCache.user_id == user.id, AiCache.cache_key == data.key,
    ))).scalar_one_or_none()
    if row:
        row.value = data.value
    else:
        db.add(AiCache(user_id=user.id, cache_key=data.key, value=data.value))
    await db.commit()
    return Response(status_code=204)


@router.delete("/cache", status_code=204)
async def delete_ai_cache(
    key: str = Query(min_length=1, max_length=255),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await db.execute(delete(AiCache).where(
        AiCache.user_id == user.id, AiCache.cache_key == key,
    ))
    await db.commit()
    return Response(status_code=204)


@router.post("/polish", response_model=PolishResponse)
async def polish_resume_endpoint(data: PolishRequest):
    try:
        result = await polish_resume(data.section_title, data.content, data.target_position)
        return PolishResponse(result=result)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI 润色失败: {str(e)}")


@router.post("/polish/stream")
async def stream_polish(data: PolishRequest):
    async def event_stream():
        try:
            async for chunk in polish_resume_stream(data.section_title, data.content, data.target_position):
                yield f"data: {chunk}\n\n"
        except Exception as e:
            logger.error(f"流式润色异常: {e}")
            yield f"data: {json.dumps({'content': '', 'error': f'AI 润色失败: {str(e)}', 'done': True})}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/explain-topic")
async def explain_topic_endpoint(
    data: ExplainTopicRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        # 学习者背景：技能熟练度 + 生成学习计划时填的现状理解，供模拟用户以「当前掌握度」身份评审
        learner_background = ""
        graph_block = ""
        if data.skill_id:
            skill = await owned_or_404(db, Skill, data.skill_id, user.id)
            if skill:
                # proficiency 为 NULL = 用户没自评过，不编一个数字冒充
                parts = [] if skill.proficiency is None else [f"技能熟练度 {skill.proficiency}/100"]
                if skill.learning_plan:
                    try:
                        prior = json.loads(skill.learning_plan).get("prior_understanding", "")
                        if prior:
                            parts.append(f"现状理解：{prior}")
                    except Exception:
                        pass
                learner_background = "；".join(parts)
                # 图谱块在服务端取，前端只报 id —— 渲染格式归后端一处，免得两边各写一套缩进
                if data.node_ids and skill.knowledge_graph:
                    try:
                        nodes = json.loads(skill.knowledge_graph)["nodes"]
                        hit = _find_nodes(nodes, set(data.node_ids))
                        graph_block = _render_graph_for_prompt(hit)
                    except Exception as e:
                        logger.warning(f"渲染图谱块失败，按无块降级: {e}")
        result = await explain_topic(
            skill_name=data.skill_name,
            step_title=data.step_title,
            step_description=data.step_description,
            topic=data.topic,
            step_type=data.step_type,
            required_level=data.required_level,
            learner_background=learner_background,
            graph_block=graph_block,
        )
        # explain_topic 已返回 {explanation, topic_keywords}（单元概述带知识点关键词，深入讲解为空数组）
        return result
    except HTTPException:
        raise  # 归属校验的 404 不能被下面的兜底吞成 500
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/cornell-prompts")
async def cornell_prompts_endpoint(data: CornellPromptsRequest):
    try:
        result = await generate_cornell_prompts(
            skill_name=data.skill_name,
            step_title=data.step_title,
            topics=data.topics,
            required_level=data.required_level,
        )
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/skill-questions", response_model=SkillQuestionsResponse)
async def skill_questions_endpoint(data: SkillQuestionsRequest):
    try:
        result = await generate_skill_questions(data.tech_name, data.category, data.required_level)
        return SkillQuestionsResponse(**result)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"生成面试题失败: {str(e)}")
