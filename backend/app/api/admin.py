"""站主管理后台：成本 / 额度 / 任务 / AI 健康。

数据全部来自现有真源，不新增埋点表：
- 成本与错误率 ← `logs/ai_audit.log`（每次 AI 调用一行 JSON）
- 用户与额度 ← users / usage_events / cdk_*
- 题库任务 ← truth_questions / interview_posts + 内存里的排队计数
- 并发与熔断 ← `services/ai_gate.stats()`
"""
from __future__ import annotations

import asyncio
import glob
import json
import os
import secrets
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.config import settings
from app.database.connection import get_db
from app.models.skill import Skill
from app.models.truth import InterviewPost, TruthQuestion
from app.models.user import CdkCode, CdkRedemption, UsageEvent, User
from app.services import ai_gate, audit
from app.services import truth_sync

router = APIRouter(prefix="/api/admin", tags=["admin"])


def _require_owner(user: User) -> None:
    if not user.is_owner:
        raise HTTPException(status_code=403, detail="仅站主可用")


# ─── 审计日志聚合 ─────────────────────────────────────
def _read_lines(path: str, limit: int) -> list[str]:
    try:
        with open(path, encoding="utf-8") as fh:
            return fh.readlines()[-limit:]
    except OSError:
        return []


def _audit_entries(limit: int = 20000) -> list[dict]:
    """读最近 limit 行审计日志（轮转文件从旧到新拼接）。"""
    log_dir = audit._logs_dir
    current = os.path.join(log_dir, "ai_audit.log")
    rotated = sorted(glob.glob(current + ".*"), key=os.path.getmtime)
    lines: list[str] = []
    for path in reversed(rotated + [current]):  # 新 → 旧
        chunk = _read_lines(path, max(0, limit - len(lines)))
        lines = chunk + lines
        if len(lines) >= limit:
            break
    out = []
    for line in lines[-limit:]:
        try:
            entry = json.loads(line)
        except (ValueError, TypeError):
            continue
        if isinstance(entry, dict) and entry.get("ts"):
            out.append(entry)
    return out


def _parse_ts(value: str) -> datetime | None:
    try:
        return datetime.strptime(value, "%Y-%m-%d %H:%M:%S")
    except (ValueError, TypeError):
        return None


def _aggregate(rows: list[dict]) -> dict:
    durations = sorted(int(r.get("duration_ms") or 0) for r in rows)
    calls = len(rows)
    return {
        "calls": calls,
        "tokens": sum(int(r.get("total_tokens") or 0) for r in rows),
        "errors": sum(1 for r in rows if r.get("status") == "error"),
        "empties": sum(1 for r in rows if r.get("status") == "empty"),
        "injection_hits": sum(1 for r in rows if r.get("injection")),
        "avg_ms": round(sum(durations) / calls) if calls else 0,
        "p95_ms": durations[min(calls - 1, int(calls * 0.95))] if calls else 0,
    }


def _audit_stats(rows: list[dict]) -> dict:
    now = datetime.now()
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    week = now - timedelta(days=7)
    parsed = [(ts, r) for r in rows if (ts := _parse_ts(r["ts"])) is not None]
    today_rows = [r for ts, r in parsed if ts >= today]
    week_rows = [r for ts, r in parsed if ts >= week]

    by_feature: dict[str, dict] = {}
    for r in week_rows:
        name = r.get("feature") or "unknown"
        bucket = by_feature.setdefault(name, {"calls": 0, "tokens": 0, "errors": 0, "_ms": 0})
        bucket["calls"] += 1
        bucket["tokens"] += int(r.get("total_tokens") or 0)
        bucket["errors"] += 1 if r.get("status") == "error" else 0
        bucket["_ms"] += int(r.get("duration_ms") or 0)
    features = [
        {
            "feature": name,
            "calls": b["calls"],
            "tokens": b["tokens"],
            "errors": b["errors"],
            "avg_ms": round(b["_ms"] / b["calls"]) if b["calls"] else 0,
        }
        for name, b in by_feature.items()
    ]
    features.sort(key=lambda item: item["calls"], reverse=True)
    return {"today": _aggregate(today_rows), "week": _aggregate(week_rows), "by_feature": features}


# ─── 概览 ────────────────────────────────────────────
@router.get("/overview")
async def overview(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    _require_owner(user)
    rows = await asyncio.to_thread(_audit_entries)

    async def count(stmt) -> int:
        return int((await db.execute(stmt)).scalar() or 0)

    day_start = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    users_total = await count(select(func.count()).select_from(User))
    users_vip = await count(select(func.count()).select_from(User).where(User.plan == "vip"))
    users_verified = await count(
        select(func.count()).select_from(User).where(User.email_verified_at.is_not(None))
    )
    usage_rows = (await db.execute(
        select(UsageEvent.kind, func.count())
        .where(UsageEvent.created_at >= day_start)
        .group_by(UsageEvent.kind)
    )).all()
    truth_total = await count(select(func.count()).select_from(TruthQuestion))
    truth_answered = await count(
        select(func.count()).select_from(TruthQuestion).where(TruthQuestion.answer_ai != "")
    )
    posts = await count(select(func.count()).select_from(InterviewPost))
    skills = await count(select(func.count()).select_from(Skill))
    cdk_codes = await count(select(func.count()).select_from(CdkCode))
    cdk_used = await count(select(func.count()).select_from(CdkRedemption))

    return {
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "ai_enabled": settings.ai_enabled,
        "model": settings.deepseek_model,
        "prompt_version": settings.prompt_version,
        "audit": _audit_stats(rows),
        "gate": ai_gate.stats(),
        "tasks": {
            "pending": truth_sync.pending_task_count(),
            "max_pending": settings.truth_task_max_pending,
            "sync_concurrency": settings.truth_sync_concurrency,
        },
        "users": {
            "total": users_total,
            "trial": max(0, users_total - users_vip),
            "vip": users_vip,
            "verified": users_verified,
        },
        "usage_events_today": {kind: n for kind, n in usage_rows},
        "cdk": {"codes": cdk_codes, "redemptions": cdk_used},
        "truth": {"posts": posts, "questions": truth_total, "answered": truth_answered},
        "skills": skills,
    }


@router.get("/audit")
async def recent_audit(
    limit: int = 100, feature: str = "", status: str = "",
    user: User = Depends(get_current_user),
):
    """最近调用明细（response 截断，避免把整篇生成内容塞进后台）。"""
    _require_owner(user)
    rows = await asyncio.to_thread(_audit_entries)
    picked = []
    for entry in reversed(rows):
        if feature and entry.get("feature") != feature:
            continue
        if status and entry.get("status") != status:
            continue
        picked.append({**entry, "response": (entry.get("response") or "")[:200]})
        if len(picked) >= max(1, min(limit, 500)):
            break
    return picked


@router.get("/users")
async def list_users(
    limit: int = 50, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    _require_owner(user)
    rows = (await db.execute(
        select(User).order_by(User.id.desc()).limit(max(1, min(limit, 200)))
    )).scalars().all()
    return [
        {
            "id": u.id,
            "email": u.email,
            "plan": u.plan,
            "email_verified": u.email_verified,
            "is_owner": u.is_owner,
            "created_at": u.created_at.isoformat() if u.created_at else None,
        }
        for u in rows
    ]


# ─── CDK ─────────────────────────────────────────────
class CdkCreateIn(BaseModel):
    count: int = Field(default=10, ge=1, le=200)
    max_uses: int = Field(default=1, ge=1, le=1000)
    days: int = Field(default=0, ge=0, le=3650)
    note: str = Field(default="", max_length=200)


def _new_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # 去掉易混的 I/O/0/1
    part = lambda: "".join(secrets.choice(alphabet) for _ in range(4))
    return f"RESUME-{part()}-{part()}"


@router.get("/cdk")
async def list_cdk(
    limit: int = 100, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    _require_owner(user)
    rows = (await db.execute(
        select(CdkCode).order_by(CdkCode.id.desc()).limit(max(1, min(limit, 500)))
    )).scalars().all()
    return [
        {
            "id": c.id,
            "code": c.code,
            "max_uses": c.max_uses,
            "used_count": c.used_count,
            "expires_at": c.expires_at.isoformat() if c.expires_at else None,
            "note": c.note,
            "created_at": c.created_at.isoformat() if c.created_at else None,
        }
        for c in rows
    ]


@router.post("/cdk", status_code=201)
async def create_cdk(
    data: CdkCreateIn, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    _require_owner(user)
    expires = (
        datetime.now() + timedelta(days=data.days) if data.days > 0 else None
    )
    codes = []
    for _ in range(data.count):
        code = _new_code()
        db.add(CdkCode(code=code, kind="vip", max_uses=data.max_uses,
                       expires_at=expires, note=data.note))
        codes.append(code)
    await db.commit()
    return {"created": len(codes), "codes": codes}
