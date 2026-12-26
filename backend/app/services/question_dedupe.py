"""题目文本去重的唯一口径（写入路径与清理脚本共用）。

跨题库同一道题可能挂着不同的 `source_question_id`，只按 id 去重挡不住；
这里按「去掉空白 / 标点 / 大小写」后的题目文本再挡一层。中文不会被误删。
"""
import json
import re

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.truth import InterviewPost, TruthQuestion


def normalize_question(text: str) -> str:
    return re.sub(r"[\s\W_]+", "", text or "").lower()


async def user_question_texts(db: AsyncSession, user_id: int) -> set[str]:
    """该用户题库里已有题目的归一化文本集合。"""
    rows = (await db.execute(
        select(TruthQuestion.question)
        .join(InterviewPost, TruthQuestion.post_id == InterviewPost.id)
        .where(InterviewPost.user_id == user_id)
    )).scalars().all()
    return {normalize_question(q) for q in rows if q}


def _text(v) -> str:
    return str(v or "").strip()


def dedupe_plan(rows: list[dict]) -> tuple[int, dict]:
    """合并一组重复题：返回 (保留行下标, 合并后的字段)。

    rows 是普通 dict（含 id / answer_ai / note / favorite / familiar / review_* /
    tech_tags / difficulty / sort_order 等）。保留优先级：有 AI 答案 > 有笔记 >
    复习次数多 > id 小（最早入库）。
    """
    keeper = max(
        range(len(rows)),
        key=lambda i: (
            bool(_text(rows[i].get("answer_ai"))),
            bool(_text(rows[i].get("note"))),
            int(rows[i].get("review_count") or 0),
            -int(rows[i].get("id") or 0),
        ),
    )
    k = rows[keeper]

    def first(key: str) -> str:
        for r in [k, *rows]:
            if _text(r.get(key)):
                return _text(r.get(key))
        return ""

    tags: list[str] = []
    for r in rows:
        raw = r.get("tech_tags") or "[]"
        try:
            for t in json.loads(raw) if isinstance(raw, str) else (raw or []):
                if t and t not in tags:
                    tags.append(str(t))
        except (TypeError, ValueError):
            continue

    dues = [r.get("review_due") for r in rows if r.get("review_due")]
    reviewed = [r.get("last_reviewed_at") for r in rows if r.get("last_reviewed_at")]
    notes = [_text(r.get("note")) for r in rows]
    difficulties = [(_text(r.get("difficulty")) or "medium") for r in rows]
    orders = [r.get("sort_order") for r in rows if r.get("sort_order") is not None]

    merged = {
        "answer_ai": first("answer_ai"),
        "answer_original": first("answer_original"),
        "note": max(notes, key=len) if notes else "",
        "favorite": any(bool(r.get("favorite")) for r in rows),
        "familiar": any(bool(r.get("familiar")) for r in rows),
        "review_count": max(int(r.get("review_count") or 0) for r in rows),
        "review_interval": max(int(r.get("review_interval") or 0) for r in rows),
        "review_ease": max((r.get("review_ease") or 0) for r in rows) or None,
        "review_due": min(dues) if dues else None,
        "last_reviewed_at": max(reviewed) if reviewed else None,
        "tech_tags": json.dumps(tags, ensure_ascii=False),
        "difficulty": next((d for d in difficulties if d != "medium"), difficulties[0]),
        "sort_order": min(orders) if orders else k.get("sort_order"),
        "source_question_id": first("source_question_id"),
        "round": first("round"),
    }
    return keeper, merged
