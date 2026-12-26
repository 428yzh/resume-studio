"""一次性：用新提示词重生成所有题的「标准答案 + 讲解要点 + 难度」。

用法（backend/ 下）：
    PYTHONPATH=. venv/Scripts/python.exe scripts/regen_answers.py
"""
import asyncio
import logging

from sqlalchemy import select

from app.database.connection import async_session, init_db
from app.models.truth import TruthQuestion
from app.services.truth_sync import _generate_answers

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")


async def main() -> None:
    await init_db()
    async with async_session() as db:
        rows = (await db.execute(select(TruthQuestion).order_by(TruthQuestion.id))).scalars().all()
    pending = [(r.id, r.question, r.answer_original or "") for r in rows]
    print(f"regenerate {len(pending)} questions …")
    failed = await _generate_answers(pending)
    print(f"done, failed={failed}")


if __name__ == "__main__":
    asyncio.run(main())
