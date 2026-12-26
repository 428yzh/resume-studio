"""把历史诊断证据里的候选追问补进问题队列（一次性，默认 dry-run）。

用法（backend/ 下）：
    venv/Scripts/python.exe scripts/backfill_feynman_questions.py
    venv/Scripts/python.exe scripts/backfill_feynman_questions.py --apply
"""
import argparse
import asyncio
import json
import re
import sys
from pathlib import Path

from sqlalchemy import select

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.database.connection import async_session
from app.models.feynman import FeynmanQuestion, FeynmanRubricEvidence


def _norm(text: str) -> str:
    return re.sub(r"\s+", "", text or "").lower()


async def main(apply: bool) -> None:
    async with async_session() as db:
        rows = (await db.execute(
            select(FeynmanRubricEvidence).order_by(FeynmanRubricEvidence.id)
        )).scalars().all()
        existing = (await db.execute(select(FeynmanQuestion))).scalars().all()
        seen: dict[int, set[str]] = {}
        for q in existing:
            seen.setdefault(q.topic_id, set()).add(_norm(q.question))

        added = 0
        for ev in rows:
            try:
                questions = json.loads(ev.follow_up or "[]")
            except (TypeError, ValueError):
                continue
            for text in questions:
                text = str(text).strip()
                norm = _norm(text)
                if not text or not norm:
                    continue
                bucket = seen.setdefault(ev.topic_id, set())
                if norm in bucket:
                    continue
                bucket.add(norm)
                added += 1
                if apply:
                    db.add(FeynmanQuestion(
                        topic_id=ev.topic_id, question=text[:500],
                        dimension=ev.dimension or "", node_id=ev.node_id,
                        status="open",
                    ))
        if apply:
            await db.commit()
        print(f"证据 {len(rows)} 条，新增候选问题 {added} 条（apply={apply}）")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    asyncio.run(main(args.apply))
