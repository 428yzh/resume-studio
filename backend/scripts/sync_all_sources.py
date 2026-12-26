"""一次性：给技能库所有技能补外部源（GitHub / 牛客）+ 已有面试鸭题补 AI。

跳过「计算机网络/操作系统」（题量 300+，用户明确排除）。
用法（backend/ 下）：
    PYTHONPATH=. venv/Scripts/python.exe scripts/sync_all_sources.py
"""
import asyncio
import logging

from sqlalchemy import select

from app.database.connection import async_session
from app.models.skill import Skill
from app.services.truth_sync import sync_skill_questions

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
SKIP_KEYWORDS = ("计算机网络", "操作系统")


async def main() -> None:
    async with async_session() as db:
        skills = (await db.execute(select(Skill).order_by(Skill.id))).scalars().all()

    for skill in skills:
        if not skill.user_id:
            continue
        if any(key in skill.name for key in SKIP_KEYWORDS):
            print(f"skip  {skill.name}（用户要求排除）")
            continue
        print(f"sync  {skill.name} …")
        await sync_skill_questions(skill.user_id, skill.id, skill.name)
        print(f"done  {skill.name}")


if __name__ == "__main__":
    asyncio.run(main())
