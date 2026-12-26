"""学习记录：一张 bucket 表 + 两个读接口。"""
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database.connection import get_db
from app.models.study import StudyBucket
from app.models.user import User

router = APIRouter(prefix="/api/study", tags=["study"])

# 单次上报上限：会话增量正常 ≤30 秒，补报也不该刷出几小时
TIME_CAP = 120

# 前端生成的 bucket key 白名单（防止拼错把脏桶写进日历）
_EXACT = {"quiz", "jd", "skills", "feynman", "resume"}
_PREFIXES = ("unit:", "skill:", "feynman:", "resume:")

# 当天详情的展示顺序：单元 → 技能 → 题库 → 费曼 → 简历 → JD
_SCOPE_ORDER = ("unit", "skill", "skills", "feynman", "quiz", "resume", "jd")


class TimeIn(BaseModel):
    day: date
    bucket_key: str
    label: str = ""
    seconds: int


def _check_day(day: date) -> None:
    """客户端本地日期，跟 UTC 可能差一天；只挡明显离谱的（时区差 ±2 天已够）"""
    today = datetime.now(timezone.utc).date()
    if abs((day - today).days) > 2:
        raise HTTPException(status_code=422, detail="日期不合理")


def _valid_bucket(key: str) -> bool:
    if key in _EXACT:
        return True
    return any(key.startswith(p) and len(key) > len(p) for p in _PREFIXES)


def _scope_of(key: str) -> str:
    return key.split(":", 1)[0] if ":" in key else key


def _rank(key: str) -> int:
    scope = _scope_of(key)
    try:
        return _SCOPE_ORDER.index(scope)
    except ValueError:
        return len(_SCOPE_ORDER)


@router.post("/time", status_code=204)
async def add_time(
    data: TimeIn, db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """同一 (user, day, bucket) 只一行，重复进入 / 多段会话自动累加。"""
    bucket_key = data.bucket_key.strip()[:80]
    if not _valid_bucket(bucket_key):
        raise HTTPException(status_code=422, detail="未知的学习板块")
    _check_day(data.day)
    seconds = min(max(data.seconds, 0), TIME_CAP)
    if seconds <= 0:
        return
    row = (await db.execute(
        select(StudyBucket).where(
            StudyBucket.user_id == user.id, StudyBucket.day == data.day,
            StudyBucket.bucket_key == bucket_key,
        )
    )).scalar_one_or_none()
    if row:
        row.seconds += seconds
        if data.label:
            row.label = data.label[:200]
    else:
        db.add(StudyBucket(
            user_id=user.id, day=data.day, bucket_key=bucket_key,
            label=data.label[:200], seconds=seconds,
        ))
    await db.commit()


@router.get("/calendar")
async def calendar(
    days: int = Query(365, ge=7, le=366),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    since = datetime.now(timezone.utc).date() - timedelta(days=days - 1)
    rows = (await db.execute(
        select(StudyBucket.day, func.sum(StudyBucket.seconds))
        .where(StudyBucket.user_id == user.id, StudyBucket.day >= since)
        .group_by(StudyBucket.day)
    )).all()
    return {"days": [
        {"day": day.isoformat(), "seconds": int(seconds or 0)}
        for day, seconds in sorted(rows)
    ]}


@router.get("/day")
async def day_detail(
    date_: str = Query(..., alias="date"),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        day = date.fromisoformat(date_)
    except ValueError:
        raise HTTPException(status_code=422, detail="日期格式应为 YYYY-MM-DD")

    rows = (await db.execute(
        select(StudyBucket).where(
            StudyBucket.user_id == user.id, StudyBucket.day == day,
        )
    )).scalars().all()

    buckets = sorted(rows, key=lambda r: (_rank(r.bucket_key), -r.seconds, r.bucket_key))
    return {
        "day": day.isoformat(),
        "seconds": sum(b.seconds for b in buckets),
        "buckets": [
            {"key": b.bucket_key, "label": b.label or b.bucket_key, "seconds": b.seconds}
            for b in buckets
        ],
    }
