import json
import logging
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession
from app.auth import get_current_user, owned_or_404
from app.database.connection import get_db
from app.models.ai_cache import AiCache
from app.models.jd_analysis import JDAnalysis
from app.models.skill import Skill
from app.models.user import User
from app.services import quota
from app.services.ai_service import (
    format_jd_context, polish_section_stream, generate_skill_questions,
    explain_topic, recommend_resources, generate_cornell_prompts,
    _find_nodes, _render_graph_for_prompt,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/ai", tags=["ai"])


class PolishSectionRequest(BaseModel):
    section_key: Literal["summary", "experience", "project", "skills"]
    content: str
    item_context: str = ""
    target_position: str = ""
    target_company: str = ""
    jd_analysis_id: int | None = None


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
    # 单元在计划里的序号（1 起）。第一单元的概述要先用几句话介绍技能本身；0 = 未知
    step_number: int = 0
    # 用户自加主题（不在图谱里）：只做单点讲解，不参与技能考核
    user_topic: bool = False


class ResourcesRequest(BaseModel):
    skill_name: str
    step_title: str = ""
    topic: str = ""


class CornellPromptsRequest(BaseModel):
    skill_name: str
    step_title: str = ""
    topics: list[str] | None = None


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
    # 单条 upsert：先查后插在并发 PUT 同一 key 时会双双 miss → IntegrityError 500
    # （实测讲解正文和资源块两个请求同 key 落库）。交给唯一约束自己判。
    _insert = pg_insert if db.bind.dialect.name == "postgresql" else sqlite_insert
    await db.execute(_insert(AiCache).values(
        user_id=user.id, cache_key=data.key, value=data.value,
    ).on_conflict_do_update(
        index_elements=[AiCache.user_id, AiCache.cache_key],
        set_={"value": data.value, "updated_at": func.now()},
    ))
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


@router.post("/polish/stream")
async def stream_polish(
    data: PolishSectionRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """区块级流式润色；岗位版本带 jd_analysis_id 时自动拼 JD 语境。

    个人摘要允许原文为空：从简历项目 / 经历摘要（item_context）生成。"""
    if not data.content.strip() and not (
        data.section_key == "summary" and data.item_context.strip()
    ):
        raise HTTPException(status_code=422, detail="内容不能为空")
    await quota.enforce(db, user, "polish")

    jd_context = ""
    if data.jd_analysis_id is not None:
        jd = await owned_or_404(db, JDAnalysis, data.jd_analysis_id, user.id, "JD 分析不存在")
        analysis = json.loads(jd.analysis_result) if isinstance(jd.analysis_result, str) else jd.analysis_result
        tech_stack = json.loads(jd.tech_stack) if isinstance(jd.tech_stack, str) else jd.tech_stack
        jd_context = format_jd_context(analysis, tech_stack, jd.jd_text)

    async def event_stream():
        try:
            async for chunk in polish_section_stream(                data.section_key, data.content, data.item_context,
                data.target_position, data.target_company, jd_context,
            ):
                yield f"data: {chunk}\n\n"
        except Exception as e:
            logger.error(f"流式润色异常: {e}")
            yield f"data: {json.dumps({'content': '', 'error': f'AI 润色失败: {str(e)}', 'done': True})}\n\n"

    await quota.record(db, user.id, "polish")
    await db.commit()
    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/explain-topic")
async def explain_topic_endpoint(
    data: ExplainTopicRequest, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        # 单元概述不算「深入知识点」额度；只有带 topic 的深入讲解才计数
        if data.topic.strip():
            await quota.enforce(db, user, "explain_topic")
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
            step_number=data.step_number,
            user_topic=data.user_topic,
        )
        # explain_topic 已返回 {explanation, topic_keywords}（单元概述带知识点关键词，深入讲解为空数组）
        if data.topic.strip():
            await quota.record(db, user.id, "explain_topic")
            await db.commit()
        return result
    except HTTPException:
        raise  # 归属校验的 404 不能被下面的兜底吞成 500
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/recommend-resources")
async def recommend_resources_endpoint(data: ResourcesRequest):
    """学习资源推荐（独立于讲解）：前端与 /explain-topic 并发请求，拿到后追加到正文末尾。

    搜索/AI 失败由服务层吞成空串 —— 资源是附加内容，不能把已经生成的讲解标成不可用；
    这里只兜意外异常。
    """
    try:
        return {"resources": await recommend_resources(
            skill_name=data.skill_name,
            step_title=data.step_title,
            topic=data.topic,
        )}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/cornell-prompts")
async def cornell_prompts_endpoint(data: CornellPromptsRequest):
    try:
        result = await generate_cornell_prompts(
            skill_name=data.skill_name,
            step_title=data.step_title,
            topics=data.topics,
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
