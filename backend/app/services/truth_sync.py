"""加技能时被动同步面试题：找技术题库 → 拉题 → AI 生成讲解 → 存库当缓存。

不抓面试鸭节选；AI 只根据题目原文扩展。生成一次后 `answer_ai` 就是缓存，
之后打开题目直接读库。多个技能命中同一个题库时按 `source_question_id` 去重。
"""
import asyncio
import json
import logging

from sqlalchemy import func, select

from app.database.connection import async_session
from app.config import settings
from app.models.skill import Skill
from app.models.truth import InterviewPost, TruthQuestion
from app.models.user import User
from app.services import quota
from app.services.ai_service import generate_answer_notes_batch
from app.services.interview_sources import fetch_external_questions
from app.services.mianshiya import (
    bank_questions,
    bank_url,
    list_banks,
    pick_banks,
)
from app.services.question_dedupe import normalize_question as _norm

logger = logging.getLogger(__name__)

# 单个技能最多同步多少题；防止「算法」这种宽泛技能一次拉几千题把 AI 打爆
SYNC_MAX_QUESTIONS_PER_SKILL = 300
# 体验版单技能上限：总额度 50，最多 5 个技能并行，正好 5 × 10
TRIAL_QUESTIONS_PER_SKILL = 10
# 批量加技能时，一次最多为几个「新」技能拉题（缓存命中的本来就不花 AI）
BULK_SYNC_LIMIT = 5
# AI 批大小 + 并发：generate_answer_notes_batch 一次处理多题
AI_BATCH_SIZE = 4
AI_CONCURRENCY = 4

_sync_locks: dict[tuple[int, int], asyncio.Lock] = {}
# 补题任务全部并行，不阻塞加技能请求；并发上限只防把主 AI 端点打满
_global_sem = asyncio.Semaphore(max(1, settings.truth_sync_concurrency))
# 排队上限：任务已经多到跑不完时直接不接，避免无限 create_task 把内存和额度拖死
_pending = 0
_pending_lock = asyncio.Lock()


def _answer_markdown(note: dict) -> str:
    """标准答案 + 少量讲解要点（给用户背/理解，不是追问方向）。"""
    summary = str(note.get("summary") or "").strip()
    points = [str(p).strip() for p in (note.get("key_points") or []) if str(p).strip()]
    if not summary:
        return ""
    if points:
        summary += "\n\n**讲解要点**\n" + "\n".join(f"- {p}" for p in points)
    return summary


def pending_task_count() -> int:
    """当前跑着 / 排队的补题任务数（管理后台展示用）。"""
    return _pending


async def sync_skill_questions(user_id: int, skill_id: int, skill_name: str) -> None:
    """后台任务：同步一个技能的技术面试题并生成 AI 讲解。"""
    global _pending
    async with _pending_lock:
        if _pending >= max(1, settings.truth_task_max_pending):
            logger.warning("补题任务排队已满，跳过 skill=%s user=%s", skill_id, user_id)
            return
        _pending += 1
    try:
        key = (user_id, skill_id)
        lock = _sync_locks.setdefault(key, asyncio.Lock())
        async with lock:
            async with _global_sem:
                ok = False
                try:
                    failed, capped = await _sync(user_id, skill_id, skill_name)
                    # 额度用完不算跑完：升级 VIP 后还要接着补题
                    ok = failed == 0 and not capped
                except Exception:
                    logger.exception("技能面试题同步失败 skill=%s user=%s", skill_id, user_id)
                if ok:
                    async with async_session() as db:
                        skill = await db.get(Skill, skill_id)
                        if skill:
                            skill.questions_synced_at = func.now()
                            await db.commit()
    finally:
        async with _pending_lock:
            _pending = max(0, _pending - 1)


async def _sync(user_id: int, skill_id: int, skill_name: str) -> tuple[int, bool]:
    banks = await list_banks()
    hits = pick_banks(banks, "", skill_name, limit=20)

    pending: list[tuple[int, str, str]] = []  # (truth_question_id, question, context)
    question_texts: set[str] = set()

    async with async_session() as db:
        user = await db.get(User, user_id)
        remaining = SYNC_MAX_QUESTIONS_PER_SKILL
        if user is not None:
            left = await quota.remaining(db, user, "truth_ai")
            if left is not None:
                remaining = min(remaining, left, TRIAL_QUESTIONS_PER_SKILL)
        # 体验版额度用完就停：不建空题，等升级后再补
        if remaining <= 0:
            return 0, True

        existing_rows = (await db.execute(
            select(TruthQuestion.question)
            .join(InterviewPost, TruthQuestion.post_id == InterviewPost.id)
            .where(InterviewPost.user_id == user_id)
        )).scalars().all()
        question_texts = {_norm(q) for q in existing_rows if q}

        for bank in hits:
            if remaining <= 0:
                break
            url = bank_url(bank["id"])
            post = (await db.execute(
                select(InterviewPost).where(
                    InterviewPost.user_id == user_id, InterviewPost.url == url
                )
            )).scalar_one_or_none()
            if not post:
                post = InterviewPost(
                    user_id=user_id, company="", source="mianshiya",
                    title=(bank.get("title") or "未命名题库")[:300],
                    url=url, author="", posted_at="",
                    content=(bank.get("description") or "")[:30000],
                )
                db.add(post)
                await db.flush()

            questions = await bank_questions(
                bank["id"], skill_name, bank.get("title") or "", remaining
            )
            for index, q in enumerate(questions):
                if remaining <= 0:
                    break
                source_id = str(q.get("id") or "").strip()
                title = (q.get("title") or "").strip()
                if not source_id or not title:
                    continue
                existing = (await db.execute(
                    select(TruthQuestion)
                    .join(InterviewPost, TruthQuestion.post_id == InterviewPost.id)
                    .where(
                        InterviewPost.user_id == user_id,
                        TruthQuestion.source_question_id == source_id,
                    )
                    .limit(1)
                )).scalar_one_or_none()
                if existing:
                    # 之前生成失败（answer_ai 为空）→ 这次重试
                    if not (existing.answer_ai or "").strip():
                        pending.append((existing.id, existing.question, ""))
                    continue
                # 跨题库同题（题源 id 不同）按归一化文本去重
                norm_title = _norm(title)
                if norm_title in question_texts:
                    continue
                row = TruthQuestion(
                    post_id=post.id,
                    question=title[:500],
                    source_question_id=source_id,
                    answer_original="",
                    answer_ai="",
                    tech_tags=json.dumps(q.get("tagList") or [], ensure_ascii=False),
                    round="",
                    sort_order=index,
                )
                db.add(row)
                await db.flush()
                pending.append((row.id, row.question, ""))
                question_texts.add(_norm(row.question))
                remaining -= 1
            await db.commit()

        # 外部源：GitHub 题库 README + 牛客搜索页，独立于面试鸭
        external = await fetch_external_questions(skill_name, limit=min(20, max(0, remaining)))
        external_posts: dict[str, InterviewPost] = {}
        for index, item in enumerate(external):
            question = (item.get("question") or "").strip()
            source_id = (item.get("source_id") or "").strip()
            if not question or not source_id or _norm(question) in question_texts:
                continue
            url = item.get("post_url") or ""
            post = external_posts.get(url)
            if post is None:
                post = (await db.execute(
                    select(InterviewPost).where(
                        InterviewPost.user_id == user_id, InterviewPost.url == url
                    )
                )).scalar_one_or_none()
                if not post:
                    post = InterviewPost(
                        user_id=user_id, company="", source=item.get("source") or "web",
                        title=(item.get("post_title") or "外部题库")[:300],
                        url=url, author="", posted_at="",
                        content=(item.get("context") or "")[:30000],
                    )
                    db.add(post)
                    await db.flush()
                external_posts[url] = post
            existing = (await db.execute(
                select(TruthQuestion.id).where(
                    TruthQuestion.post_id == post.id,
                    TruthQuestion.source_question_id == source_id,
                ).limit(1)
            )).scalar_one_or_none()
            if existing:
                continue
            context = (item.get("context") or "").strip()[:2000]
            row = TruthQuestion(
                post_id=post.id,
                question=question[:500],
                source_question_id=source_id,
                answer_original=context,
                answer_ai="",
                tech_tags=json.dumps([skill_name], ensure_ascii=False),
                round="",
                sort_order=index,
            )
            db.add(row)
            await db.flush()
            pending.append((row.id, row.question, context))
            question_texts.add(_norm(row.question))
            remaining -= 1
            if remaining <= 0:
                break
        await db.commit()

    if pending:
        failed = await _generate_answers(pending)
    else:
        failed = 0
    logger.info(
        "技能「%s」面试题同步完成：面试鸭题库 %s 个 / 外部源 %s 题，待生成/重试 %s 题，失败 %s",
        skill_name, len(hits), len(external), len(pending), failed,
    )
    return failed, False


async def _generate_answers(pending: list[tuple[int, str, str]]) -> int:
    """4 题一批、最多 4 批并发；返回没生成出答案的题数（下次同步重试）。"""
    batches = [
        pending[i: i + AI_BATCH_SIZE]
        for i in range(0, len(pending), AI_BATCH_SIZE)
    ]
    sem = asyncio.Semaphore(AI_CONCURRENCY)
    failed = 0

    async def run(batch: list[tuple[int, str, str]]) -> None:
        nonlocal failed
        async with sem:
            notes = await generate_answer_notes_batch(
                [{"question": question, "context": context} for _, question, context in batch]
            )
            async with async_session() as db:
                changed = False
                for (qid, _, _), note in zip(batch, notes):
                    text = _answer_markdown(note)
                    if not text:
                        failed += 1
                        continue
                    row = await db.get(TruthQuestion, qid)
                    if row:
                        row.answer_ai = text
                        difficulty = str(note.get("difficulty") or "").strip()
                        if difficulty in ("easy", "medium", "hard"):
                            row.difficulty = difficulty
                        changed = True
                if changed:
                    await db.commit()

    await asyncio.gather(*(run(batch) for batch in batches))
    return failed
