"""体验版额度 + 兑换码解锁。

额度能直接从业务表数出来的就从业务表数（简历 / JD / 技能 / 房间 / 题库答案），
数不出来的按次动作记 `usage_events`（润色 / 深入知识点）。这样不会出现两份计数器对不上。
"""
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.feynman import FeynmanTopic
from app.models.jd_analysis import JDAnalysis
from app.models.resume import Resume
from app.models.skill import Skill
from app.models.truth import InterviewPost, TruthQuestion
from app.models.user import UsageEvent, User

# 「简历最多两个、岗位版本两个」；其余按次。改额度只改这一处。
TRIAL_LIMITS: dict[str, int] = {
    "resume": 2,
    "resume_variant": 2,
    "polish": 3,
    "jd": 5,
    "skill": 2,
    "feynman_room": 1,
    "explain_topic": 5,
    "truth_ai": 50,
}

LABELS: dict[str, str] = {
    "resume": "简历",
    "resume_variant": "岗位版本",
    "polish": "AI 润色",
    "jd": "JD 分析",
    "skill": "技能",
    "feynman_room": "费曼房间",
    "explain_topic": "深入知识点",
    "truth_ai": "面试题 AI 生成",
}


def is_unlimited(user: User) -> bool:
    """站主 + 兑换码解锁的 VIP 不限额。"""
    return user.plan == "vip" or user.id == settings.owner_user_id


async def used_count(db: AsyncSession, user_id: int, kind: str) -> int:
    if kind in ("polish", "explain_topic"):
        return (await db.execute(
            select(func.count()).select_from(UsageEvent).where(
                UsageEvent.user_id == user_id, UsageEvent.kind == kind,
            )
        )).scalar_one()
    if kind == "resume":
        return (await db.execute(
            select(func.count()).select_from(Resume).where(
                Resume.user_id == user_id, Resume.parent_resume_id.is_(None),
            )
        )).scalar_one()
    if kind == "resume_variant":
        return (await db.execute(
            select(func.count()).select_from(Resume).where(
                Resume.user_id == user_id, Resume.parent_resume_id.is_not(None),
            )
        )).scalar_one()
    if kind == "jd":
        return (await db.execute(
            select(func.count()).select_from(JDAnalysis).where(JDAnalysis.user_id == user_id)
        )).scalar_one()
    if kind == "skill":
        return (await db.execute(
            select(func.count()).select_from(Skill).where(Skill.user_id == user_id)
        )).scalar_one()
    if kind == "feynman_room":
        return (await db.execute(
            select(func.count()).select_from(FeynmanTopic).where(FeynmanTopic.user_id == user_id)
        )).scalar_one()
    if kind == "truth_ai":
        # 只数已经生成出答案的题：空答案的题下次还会重试，不算花过 AI
        return (await db.execute(
            select(func.count()).select_from(TruthQuestion)
            .join(InterviewPost, TruthQuestion.post_id == InterviewPost.id)
            .where(
                InterviewPost.user_id == user_id,
                func.length(func.trim(TruthQuestion.answer_ai)) > 0,
            )
        )).scalar_one()
    raise ValueError(f"unknown quota kind: {kind}")


async def remaining(db: AsyncSession, user: User, kind: str) -> int | None:
    """None = 不限额。"""
    if is_unlimited(user):
        return None
    return max(0, TRIAL_LIMITS[kind] - await used_count(db, user.id, kind))


async def enforce(db: AsyncSession, user: User, kind: str, amount: int = 1) -> None:
    left = await remaining(db, user, kind)
    if left is None:
        return
    if left < amount:
        label = LABELS.get(kind, kind)
        raise HTTPException(
            status_code=403,
            detail=(
                f"体验版「{label}」额度已用完（{TRIAL_LIMITS[kind]}）。"
                "输入 CDK 兑换码可解锁全部功能。"
            ),
        )


async def record(db: AsyncSession, user_id: int, kind: str, amount: int = 1) -> None:
    for _ in range(max(0, amount)):
        db.add(UsageEvent(user_id=user_id, kind=kind))


async def summary(db: AsyncSession, user: User) -> dict:
    if is_unlimited(user):
        return {"plan": "vip", "unlimited": True, "limits": {}, "used": {}}
    used = {kind: await used_count(db, user.id, kind) for kind in TRIAL_LIMITS}
    return {
        "plan": "trial",
        "unlimited": False,
        "limits": TRIAL_LIMITS,
        "used": used,
    }
