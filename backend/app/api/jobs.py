from datetime import date, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database.connection import get_db
from app.models.job import Job
from app.models.resume import Resume
from app.models.skill import Skill
from app.models.user import User
from app.schemas.job import JobRefreshResponse, JobResponse
from app.services.job_service import (
    SEARCH_WINDOW_DAYS,
    JobSearchError,
    build_search_profile,
    describe_refresh,
    search_jobs,
)

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


async def _list(db: AsyncSession, user_id: int) -> list[Job]:
    return (await db.execute(
        select(Job).where(Job.user_id == user_id).order_by(Job.id)
    )).scalars().all()


async def _prune_expired(db: AsyncSession, user_id: int) -> None:
    """清掉该用户缓存里已超在招窗口的岗位（日期未知的用缓存时间当代理）"""
    cutoff = (date.today() - timedelta(days=SEARCH_WINDOW_DAYS)).isoformat()
    await db.execute(
        delete(Job).where(
            Job.user_id == user_id,
            func.coalesce(Job.posted_at, func.date(Job.created_at)) < cutoff,
        )
    )
    await db.commit()


async def _refresh(db: AsyncSession, user_id: int) -> dict:
    """简历画像 → 联网搜索 → 代码层校验/过滤 → 替换缓存。

    失败（JobSearchError）走信封且**保留旧数据**（顺手 prune 超窗行）；
    成功（ok/empty）一律替换缓存 —— empty 就是替换成空，不用旧数据冒充新结果。
    画像与缓存都按用户隔离：只读本人的简历/技能，只删本人的岗位。
    """
    resumes = (await db.execute(
        select(Resume).where(Resume.user_id == user_id)
    )).scalars().all()
    skill_names = (await db.execute(
        select(Skill.name).where(Skill.user_id == user_id)
    )).scalars().all()
    profile = build_search_profile(list(resumes), list(skill_names))

    try:
        jobs, stats = await search_jobs(profile)
    except JobSearchError as e:
        await _prune_expired(db, user_id)
        return {"status": "error", "message": str(e), "jobs": await _list(db, user_id)}

    for old in await _list(db, user_id):
        await db.delete(old)
    for j in jobs:
        db.add(Job(user_id=user_id, **j))
    await db.commit()
    return {
        "status": "ok" if jobs else "empty",
        "message": describe_refresh(stats),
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
