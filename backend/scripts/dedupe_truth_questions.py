"""合并历史重复面试题（按归一化题面；默认只报告，--apply 才删）。

去重规则与写入路径共用 `services/question_dedupe.py`：
保留有 AI 答案 / 有笔记 / 复习次数多的那条，并把收藏、笔记、技术标签、
Anki 复习状态合并过去，再删其余副本。只处理同一用户的题。
"""
import argparse
import asyncio
import sys
from collections import defaultdict
from pathlib import Path

from sqlalchemy import select

# 直接 `python scripts/xxx.py` 跑时 sys.path[0] 是 scripts/，找不到 app 包
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.database.connection import async_session
from app.models.truth import InterviewPost, TruthQuestion
from app.services.question_dedupe import dedupe_plan, normalize_question

_FIELDS = (
    "answer_ai", "answer_original", "note", "favorite", "familiar",
    "review_count", "review_interval", "review_ease", "review_due",
    "last_reviewed_at", "tech_tags", "difficulty", "sort_order",
    "source_question_id", "round",
)


def _as_dict(q: TruthQuestion) -> dict:
    return {"id": q.id, **{f: getattr(q, f) for f in _FIELDS}}


async def main(apply: bool) -> None:
    async with async_session() as db:
        rows = (await db.execute(
            select(TruthQuestion, InterviewPost.user_id)
            .join(InterviewPost, TruthQuestion.post_id == InterviewPost.id)
        )).all()
        groups: dict[tuple[int, str], list[TruthQuestion]] = defaultdict(list)
        for question, user_id in rows:
            groups[(user_id, normalize_question(question.question))].append(question)

        dup_groups = {k: v for k, v in groups.items() if len(v) > 1}
        print(f"共 {len(rows)} 题，{len(dup_groups)} 组重复（涉及 {sum(len(v) for v in dup_groups.values())} 行）")
        if not dup_groups:
            return

        removed = 0
        for (user_id, _), items in sorted(dup_groups.items(), key=lambda kv: kv[0][1]):
            dicts = [_as_dict(q) for q in items]
            keeper_index, merged = dedupe_plan(dicts)
            keeper = items[keeper_index]
            others = [q for i, q in enumerate(items) if i != keeper_index]
            print(f"- user={user_id} 保留 #{keeper.id}「{keeper.question[:40]}」，删除 {[q.id for q in others]}")
            if not apply:
                continue
            for field, value in merged.items():
                setattr(keeper, field, value)
            for q in others:
                await db.delete(q)
            removed += len(others)

        if apply:
            await db.commit()
            print(f"已合并，删除 {removed} 行")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true", help="真正写库（默认只报告）")
    args = parser.parse_args()
    asyncio.run(main(args.apply))
