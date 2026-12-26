from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database.connection import get_db
from app.models.job import Job
from app.models.resume import Resume
from app.models.skill import Skill
from app.models.user import User
from app.schemas.job import JobRefreshResponse, JobResponse
from app.services.job_service import (
    MSG_EMPTY,
    MSG_OK,
    JobSearchError,
    build_search_profile,
    search_jobs,
)

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


async def _list(db: AsyncSession, user_id: int) -> list[Job]:
    return (await db.execute(
        select(Job).where(Job.user_id == user_id).order_by(Job.id)
    )).scalars().all()


async def _refresh(db: AsyncSession, user_id: int) -> dict:
    """简历画像 → 联网搜索 → 替换缓存。

    失败（JobSearchError）走信封且**保留旧数据**；
    成功（ok/empty）一律替换缓存 —— empty 就是替换成空，不用旧数据冒充新结果。
    画像与缓存都按用户隔离：只读本人的简历/技能，只删本人的岗位。
    """
    # 画像只读基础版本：岗位版本是同一份经历的多个快照，重复计入会放大某些技能
    resumes = (await db.execute(
        select(Resume).where(
            Resume.user_id == user_id, Resume.parent_resume_id.is_(None),
        )
    )).scalars().all()
    skill_names = (await db.execute(
        select(Skill.name).where(Skill.user_id == user_id)
    )).scalars().all()
    profile = build_search_profile(list(resumes), list(skill_names))

    try:
        jobs = await search_jobs(profile)
    except JobSearchError as e:
        return {"status": "error", "message": str(e), "jobs": await _list(db, user_id)}

    for old in await _list(db, user_id):
        await db.delete(old)
    for j in jobs:
        db.add(Job(user_id=user_id, **j))
    await db.commit()
    return {
        "status": "ok" if jobs else "empty",
        "message": MSG_OK if jobs else MSG_EMPTY,
        "jobs": await _list(db, user_id),
    }


@router.get("", response_model=list[JobResponse])
async def list_jobs(
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    """获取缓存的岗位推荐"""
    return await _list(db, user.id)


@router.post("/refresh", response_model=JobRefreshResponse)
async def refresh_jobs(
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    """根据简历画像联网搜索并刷新岗位推荐（HTTP 恒 200，结果语义在 status 字段）"""
    return await _refresh(db, user.id)
