"""真题库：从面试鸭题库抓真实面试题，答案 = AI 根据题目原文扩展。

被动同步在加技能时触发（services/truth_sync.py）；这里的主动抓取只补公司题库
（当前技能库 ∩ 该公司题库），后台任务，前端轮询进度。
"""
import asyncio
import json
import logging
import time
import uuid
from collections import Counter
from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user, owned_or_404
from app.database.connection import async_session, get_db
from app.models.skill import Skill
from app.models.truth import InterviewPost, TruthQuestion
from app.models.user import User
from app.services.ai_service import generate_answer_notes_batch
from app.services import quota
from app.services.question_dedupe import normalize_question, user_question_texts
from app.services.mianshiya import (
    MianshiyaError,
    bank_questions,
    bank_url,
    list_banks,
    matches_tech,
    pick_banks,
    question_url,
)

router = APIRouter(prefix="/api/truth", tags=["truth"])
logger = logging.getLogger(__name__)


def get_session_factory():
    """后台任务用的 session 工厂。测试覆盖它指向内存库，别让抓取任务写进开发库。"""
    return async_session


# ─── 抓取任务（单进程内存） ───────────────────────────────────────
# ponytail: 任务状态只活在进程里，重启即丢；单用户低频操作，够用。
# 多实例部署时换成 DB / Redis，按 job 表轮询。
_jobs: dict[str, dict] = {}


class RefreshRequest(BaseModel):
    company: str = Field(default="", max_length=50)
    # 技术名来自技能库（具体技术，不分类）；上限跟技能名一样长
    tech: str = Field(default="", max_length=100)
    limit: int = Field(default=10, ge=1, le=30)


class QuestionStateRequest(BaseModel):
    favorite: Optional[bool] = None
    familiar: Optional[bool] = None
    note: Optional[str] = None
    review_rating: Optional[str] = None  # again / hard / good / easy


def _public_job(job: dict) -> dict:
    return {
        "id": job["id"],
        "status": job["status"],  # running / done / error / cancelled
        "stage": job["stage"],  # searching / fetching / generating / done
        "total": job["total"],
        "processed": job["processed"],
        "questions": job["questions"],
        "failed": job["failed"],
        "ai_ms": job["ai_ms"],
        "ai_calls": job["ai_calls"],
        "message": job["message"],
    }


@router.post("/refresh", status_code=202)
async def start_refresh(
    req: RefreshRequest,
    user: User = Depends(get_current_user),
    factory=Depends(get_session_factory),
):
    # 同一用户同时只跑一个抓取；连点返回同一个任务（前端继续轮询即可）
    for job in _jobs.values():
        if job["user_id"] == user.id and job["status"] == "running":
            return _public_job(job)

    job = {
        "id": uuid.uuid4().hex,
        "user_id": user.id,
        "status": "running",
        "stage": "searching",
        "total": 0,
        "processed": 0,
        "questions": 0,
        "failed": 0,
        "ai_ms": 0,
        "ai_calls": 0,
        "message": "",
        "cancel": False,
    }
    _jobs[job["id"]] = job
    # 事件循环只持弱引用：任务句柄必须挂在 job 上，否则长任务可能被 GC
    job["task"] = asyncio.create_task(_run_refresh(job, req, factory))
    return _public_job(job)


@router.get("/refresh/{job_id}")
async def refresh_status(job_id: str, user: User = Depends(get_current_user)):
    job = _jobs.get(job_id)
    if not job or job["user_id"] != user.id:
        raise HTTPException(status_code=404, detail="抓取任务不存在")
    return _public_job(job)


@router.delete("/refresh/{job_id}", status_code=204)
async def cancel_refresh(job_id: str, user: User = Depends(get_current_user)):
    job = _jobs.get(job_id)
    if not job or job["user_id"] != user.id:
        raise HTTPException(status_code=404, detail="抓取任务不存在")
    if job["status"] == "running":
        job["cancel"] = True


def _excerpt(content: str, size: int = 160) -> str:
    import re

    text = re.sub(r"^#{1,6}\s*", "", content or "", flags=re.M)
    return re.sub(r"\s+", " ", text).strip()[:size]


# ─── 后台抓取 ────────────────────────────────────────────────────
# 节选 1–2 秒/题（并发抓），AI 单题 5–6 秒 → 合批 4 题一次调用、4 批并发，
# 30 题从串行 3 分钟压到 20 秒级。写库仍逐题提交。
_ANSWER_BATCH = 4
_ANSWER_CONCURRENCY = 4


def _answer_text(notes: dict) -> str:
    """标准答案 + 少量讲解要点。"""
    summary = (notes.get("summary") or "").strip()
    points = [p for p in (notes.get("key_points") or []) if p]
    if not summary:
        return ""
    if not points:
        return summary
    return summary + "\n\n**讲解要点**\n" + "\n".join(f"- {p}" for p in points)


async def _run_refresh(job: dict, req: RefreshRequest, factory) -> None:
    async with factory() as db:
        try:
            banks = pick_banks(await list_banks(), req.company, req.tech)
            if not banks:
                job["status"] = "done"
                job["stage"] = "done"
                job["message"] = "没有匹配的题库，换个公司或方向试试"
                return

            # 体验版 AI 生成额度：0 就直接报清楚，别抓一堆题全生成失败
            limit = req.limit
            user = await db.get(User, job["user_id"])
            if user is not None:
                left = await quota.remaining(db, user, "truth_ai")
                if left is not None:
                    if left <= 0:
                        job["status"] = "error"
                        job["stage"] = "done"
                        job["message"] = "体验版面试题 AI 生成额度已用完，输入 CDK 兑换码可继续"
                        return
                    limit = min(limit, left)

            # 按公司主动抓取时，只收「当前技能库」相关的题
            skill_names: list[str] = []
            if req.company.strip() and not req.tech.strip():
                skill_names = list((await db.execute(
                    select(Skill.name).where(Skill.user_id == job["user_id"])
                )).scalars().all())
                if not skill_names:
                    job["status"] = "done"
                    job["stage"] = "done"
                    job["message"] = "技能库还是空的：先加技能，再按公司抓取"
                    return

            urls = [bank_url(bank["id"]) for bank in banks]
            posts = {
                post.url: post
                for post in (await db.execute(
                    select(InterviewPost).where(
                        InterviewPost.user_id == job["user_id"],
                        InterviewPost.url.in_(urls),
                    )
                )).scalars()
            }
            seen_titles: dict[str, set[str]] = {}
            if posts:
                rows = (await db.execute(
                    select(InterviewPost.url, TruthQuestion.question)
                    .join(TruthQuestion, TruthQuestion.post_id == InterviewPost.id)
                    .where(InterviewPost.id.in_([post.id for post in posts.values()]))
                )).all()
                for url, title in rows:
                    seen_titles.setdefault(url, set()).add(title)

            # (题目, 题库, 题库 url, sort_order)；sort_order 从已入库数往后排，跨批次不打架
            # 全局文本去重：同一道题可能在多个题库出现（题源 id 不同），只按 id 会存重复
            known_texts = await user_question_texts(db, job["user_id"])
            targets: list[tuple[dict, dict, str, int]] = []
            for bank in banks:
                url = bank_url(bank["id"])
                remain = limit - len(targets)
                if remain <= 0:
                    break
                found = await bank_questions(
                    bank["id"], req.tech, bank.get("title") or "", remain * 3
                )
                seen = seen_titles.setdefault(url, set())
                base = len(seen)
                taken = 0
                for question in found:
                    title = (question.get("title") or "").strip()
                    norm = normalize_question(title)
                    if not title or title in seen or norm in known_texts:
                        continue
                    if skill_names and not any(
                        matches_tech(question.get("tagList") or [], name, title)
                        for name in skill_names
                    ):
                        continue
                    seen.add(title)
                    known_texts.add(norm)
                    targets.append((question, bank, url, base + taken))
                    taken += 1
                    if taken >= remain:
                        break

            job["total"] = len(targets)
            if not targets:
                job["status"] = "done"
                job["stage"] = "done"
                job["message"] = "没有新的题目，换个公司或方向试试"
                return

            sem = asyncio.Semaphore(_ANSWER_CONCURRENCY)

            batches = [
                list(range(start, min(start + _ANSWER_BATCH, len(targets))))
                for start in range(0, len(targets), _ANSWER_BATCH)
            ]

            async def generate(indexes: list[int]):
                """一批题共用一次 AI 调用；整批失败只影响自己这批。"""
                try:
                    async with sem:
                        job["stage"] = "generating"
                        started = time.monotonic()
                        notes = await generate_answer_notes_batch(
                            [{"question": targets[i][0]["title"]} for i in indexes],
                            req.company,
                        )
                        job["ai_ms"] += int((time.monotonic() - started) * 1000)
                        job["ai_calls"] += len(indexes)
                        return indexes, notes
                except Exception as e:  # CancelledError 不在此列，取消仍会真的中断
                    logger.warning(f"真题 AI 生成失败（{len(indexes)} 题）：{e}")
                    return indexes, [{"summary": "", "key_points": []} for _ in indexes]

            tasks = [asyncio.create_task(generate(indexes)) for indexes in batches]
            first_error = ""
            cancelled = False
            for future in asyncio.as_completed(tasks):
                indexes, notes = await future
                for index, note in zip(indexes, notes):
                    question, bank, url, order = targets[index]
                    answer = _answer_text(note)
                    if not answer:
                        job["failed"] += 1
                        job["processed"] += 1
                        first_error = first_error or "AI 没生成出答案"
                        continue
                    try:
                        post = posts.get(url)
                        if not post:
                            post = InterviewPost(
                                user_id=job["user_id"],
                                company=req.company.strip(),
                                title=(bank.get("title") or "未命名题库")[:300],
                                url=url,
                                author="",
                                posted_at="",
                                content=(bank.get("description") or "")[:30000],
                            )
                            db.add(post)
                            await db.flush()
                            posts[post.url] = post
                        db.add(TruthQuestion(
                            post_id=post.id,
                            question=(question.get("title") or "").strip()[:500],
                            source_question_id=str(question.get("id") or ""),
                            answer_original="",
                            answer_ai=answer,
                            tech_tags=json.dumps(question.get("tagList") or [], ensure_ascii=False),
                            difficulty=(note.get("difficulty") or "medium"),
                            round="",
                            sort_order=order,
                        ))
                        await db.commit()
                        job["questions"] += 1
                    except Exception as e:  # 单题入库失败不拖垮整次抓取
                        await db.rollback()
                        logger.warning(f"真题入库失败 {(question.get('title') or '')[:40]}: {e}")
                        job["failed"] += 1
                        first_error = first_error or str(e)
                    finally:
                        job["processed"] += 1

                if job["cancel"]:
                    cancelled = True
                    break

            if cancelled:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
                job["status"] = "cancelled"
                job["stage"] = "done"
                job["message"] = "已取消，已抓到的题已保留"
                return

            job["stage"] = "done"
            if job["questions"] == 0:
                job["status"] = "error"
                job["message"] = first_error[:300] or "没有抽到可用的题目"
            else:
                job["status"] = "done"
                job["message"] = f"新入库 {job['questions']} 题"
        except MianshiyaError as e:
            await db.rollback()
            job["status"] = "error"
            job["message"] = str(e)[:300]
        except Exception as e:
            await db.rollback()
            logger.exception("真题抓取任务异常")
            job["status"] = "error"
            job["message"] = f"抓取失败：{e}"[:300]


# ─── 读取 ────────────────────────────────────────────────────────
def _question_dict(q: TruthQuestion, post: InterviewPost) -> dict:
    try:
        tags = json.loads(q.tech_tags) if isinstance(q.tech_tags, str) else (q.tech_tags or [])
    except json.JSONDecodeError:
        tags = []
    return {
        "id": q.id,
        "question": q.question,
        "source_question_id": q.source_question_id or "",
        "answer_ai": (q.answer_ai or "").strip(),
        "tech_tags": tags,
        "round": q.round or "",
        "favorite": bool(q.favorite),
        "familiar": bool(q.familiar),
        "difficulty": q.difficulty or "medium",
        "note": q.note or "",
        "review_due": q.review_due.isoformat() if q.review_due else None,
        "review_interval": q.review_interval or 0,
        "review_ease": q.review_ease or 2.5,
        "review_count": q.review_count or 0,
        "last_reviewed_at": q.last_reviewed_at.isoformat() if q.last_reviewed_at else None,
        "post_id": post.id,
        "source": post.source or "mianshiya",
        "question_url": (
            question_url(q.source_question_id)
            if (post.source or "mianshiya") == "mianshiya" and q.source_question_id
            else post.url
        ),
        "post_title": post.title,
        "post_url": post.url,
        "posted_at": post.posted_at or "",
        "company": post.company or "",
    }


@router.get("/questions")
async def list_questions(
    company: str = "",
    tech: str = "",
    q: str = "",
    favorite: bool = False,
    familiar: bool = False,
    difficulty: str = "",
    limit: int = 100,
    offset: int = 0,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    rows = (await db.execute(
        select(TruthQuestion, InterviewPost)
        .join(InterviewPost, TruthQuestion.post_id == InterviewPost.id)
        .where(InterviewPost.user_id == user.id)
        .order_by(InterviewPost.id.desc(), TruthQuestion.sort_order)
    )).all()
    all_items = [_question_dict(question, post) for question, post in rows]

    # 筛选在 Python 做：tech_tags 是 JSON 文本，个人题库量级（几百条）一次取完最省事。
    # ponytail: 上万条时把这几个条件下推 SQL / 建标签表。
    items = [
        it for it in all_items
        if (not company or it["company"] == company)
        and matches_tech(it["tech_tags"], tech, it["question"])
        and (not favorite or it["favorite"])
        and (not familiar or it["familiar"])
        and (not difficulty or it["difficulty"] == difficulty)
        and (not q or q.lower() in f"{it['question']} {it['answer_ai']}".lower())
    ]
    companies = Counter(it["company"] for it in all_items if it["company"])
    tags = Counter(tag for it in all_items for tag in it["tech_tags"])
    return {
        "items": items[offset: offset + max(1, min(limit, 500))],
        "total": len(items),
        "companies": [{"name": n, "count": c} for n, c in companies.most_common()],
        "tech_tags": [{"name": n, "count": c} for n, c in tags.most_common()],
    }


@router.get("/questions/{question_id}")
async def get_question(
    question_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    row = (await db.execute(
        select(TruthQuestion, InterviewPost)
        .join(InterviewPost, TruthQuestion.post_id == InterviewPost.id)
        .where(TruthQuestion.id == question_id, InterviewPost.user_id == user.id)
    )).first()
    if not row:
        raise HTTPException(status_code=404, detail="题目不存在")
    question, post = row
    siblings = (await db.execute(
        select(TruthQuestion)
        .where(TruthQuestion.post_id == post.id)
        .order_by(TruthQuestion.sort_order)
    )).scalars().all()
    return {
        "question": _question_dict(question, post),
        "siblings": [
            {
                "id": s.id, "question": s.question,
                "favorite": bool(s.favorite), "familiar": bool(s.familiar),
            }
            for s in siblings
        ],
    }


@router.put("/questions/{question_id}/state")
async def update_question_state(
    question_id: int,
    data: QuestionStateRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    row = (await db.execute(
        select(TruthQuestion, InterviewPost)
        .join(InterviewPost, TruthQuestion.post_id == InterviewPost.id)
        .where(TruthQuestion.id == question_id, InterviewPost.user_id == user.id)
    )).first()
    if not row:
        raise HTTPException(status_code=404, detail="题目不存在")
    question, post = row
    if data.favorite is not None:
        question.favorite = data.favorite
    if data.familiar is not None:
        question.familiar = data.familiar
    if data.note is not None:
        question.note = data.note[:5000]

    rating = (data.review_rating or "").strip().lower()
    if rating in ("again", "hard", "good", "easy"):
        days = {"again": 1, "hard": 2, "good": 4, "easy": 7}[rating]
        ease = question.review_ease or 2.5
        if rating == "again":
            ease = max(1.3, ease - 0.2)
        elif rating == "hard":
            ease = max(1.3, ease - 0.15)
        elif rating == "easy":
            ease = min(3.0, ease + 0.15)
        now = datetime.utcnow()
        question.review_interval = days
        question.review_ease = ease
        question.review_due = now + timedelta(days=days)
        question.review_count = (question.review_count or 0) + 1
        question.last_reviewed_at = now
        question.familiar = rating in ("good", "easy")

    await db.commit()
    return _question_dict(question, post)


@router.get("/posts")
async def list_posts(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    posts = (await db.execute(
        select(InterviewPost).where(InterviewPost.user_id == user.id).order_by(InterviewPost.id.desc())
    )).scalars().all()
    if not posts:
        return []
    by_post: dict[int, list[TruthQuestion]] = {}
    questions = (await db.execute(
        select(TruthQuestion).where(TruthQuestion.post_id.in_([p.id for p in posts]))
    )).scalars().all()
    for question in questions:
        by_post.setdefault(question.post_id, []).append(question)
    return [
        {
            "id": p.id,
            "company": p.company or "",
            "source": p.source or "mianshiya",
            "title": p.title,
            "url": p.url,
            "author": p.author or "",
            "posted_at": p.posted_at or "",
            "excerpt": _excerpt(p.content),
            "question_count": len(by_post.get(p.id, [])),
        }
        for p in posts
    ]


@router.get("/posts/{post_id}")
async def get_post_detail(
    post_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    post = await owned_or_404(db, InterviewPost, post_id, user.id)
    questions = (await db.execute(
        select(TruthQuestion)
        .where(TruthQuestion.post_id == post.id)
        .order_by(TruthQuestion.sort_order)
    )).scalars().all()
    return {
        "id": post.id,
        "company": post.company or "",
        "title": post.title,
        "url": post.url,
        "author": post.author or "",
        "posted_at": post.posted_at or "",
        "content": post.content or "",
        "question_count": len(questions),
        "answer_count": sum(1 for q in questions if (q.answer_ai or "").strip()),
        "questions": [_question_dict(q, post) for q in questions],
    }
