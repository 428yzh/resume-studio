"""一次性迁移：SQLite 文件 → PostgreSQL。

用法（在 backend/ 目录下）：
    venv/Scripts/python.exe scripts/migrate_sqlite_to_pg.py
    venv/Scripts/python.exe scripts/migrate_sqlite_to_pg.py --source ./resume_app.db --force

做三件事：
  1. 在目标库按模型建表（create_all，与线上启动同一份 metadata）
  2. 按外键拓扑顺序逐表搬数据（父表先写，子表后写）
  3. 把 PostgreSQL 的自增序列推到当前最大 id —— 不推的话，
     迁移后第一次 INSERT 会撞上已存在的 id 报 UniqueViolation

目标库非空时默认拒绝执行，确认要覆盖再加 --force。
"""
import argparse
import asyncio
import sys
from pathlib import Path

# 直接 `python scripts/xxx.py` 跑时 sys.path[0] 是 scripts/，找不到 app 包
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import func, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.database.connection import Base

BATCH = 500
# 不搬的表：只在 SQLite 时代存在过的废弃表
SKIP_TABLES = {"app_settings"}


async def _load_models() -> None:
    """把模型全 import 一遍，Base.metadata 才有表定义（与 init_db 同一份）。"""
    from app.models.user import (  # noqa: F401
        User, AuthSession, AuthToken, CdkCode, CdkRedemption, UsageEvent,
    )
    from app.models.resume import Resume  # noqa: F401
    from app.models.template import ResumeTemplate  # noqa: F401
    from app.models.jd_analysis import JDAnalysis  # noqa: F401
    from app.models.job import Job  # noqa: F401
    from app.models.skill import (  # noqa: F401
        Skill, LearningResource, InterviewQuestion, SkillNote, SkillAnnotation,
    )
    from app.models.quiz import Question, QuizSession, QuizAnswer  # noqa: F401
    from app.models.truth import InterviewPost, TruthQuestion  # noqa: F401
    from app.models.feynman import (  # noqa: F401
        FeynmanTopic, FeynmanMessage, FeynmanProblem, FeynmanRubricEvidence, FeynmanQuestion,
    )
    from app.models.ai_cache import AiCache  # noqa: F401
    from app.models.study import StudyBucket  # noqa: F401


async def migrate(source_url: str, target_url: str, force: bool) -> int:
    await _load_models()

    src = create_async_engine(source_url)
    dst = create_async_engine(target_url)

    async with src.connect() as sconn:
        src_tables = set(
            (await sconn.execute(text(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ))).scalars()
        )
    if not src_tables:
        print(f"源库里没有表：{source_url}")
        return 1

    if force:
        # 重建：create_all 只建缺失的表，不认识的旧列宽会留下来
        async with dst.begin() as dconn:
            await dconn.run_sync(Base.metadata.drop_all)
            await dconn.run_sync(Base.metadata.create_all)
    else:
        async with dst.begin() as dconn:
            await dconn.run_sync(Base.metadata.create_all)
        async with dst.connect() as dconn:
            occupied = []
            for table in Base.metadata.sorted_tables:
                n = (await dconn.execute(select(func.count()).select_from(table))).scalar()
                if n:
                    occupied.append(f"{table.name}({n})")
            if occupied:
                print("目标库已有数据：" + ", ".join(occupied))
                print("确认要覆盖请加 --force（会重建目标库同名表）")
                return 1

    total = 0
    skipped: list[str] = []
    async with src.connect() as sconn, dst.begin() as dconn:
        # sorted_tables 已按外键依赖排好序：父表在子表前面
        for table in Base.metadata.sorted_tables:
            if table.name in SKIP_TABLES or table.name not in src_tables:
                print(f"跳过 {table.name}（源库没有这张表）")
                continue

            rows = (await sconn.execute(select(table))).all()
            if not rows:
                print(f"{table.name}: 0")
                continue

            payload = [dict(r._mapping) for r in rows]
            for i in range(0, len(payload), BATCH):
                chunk = payload[i:i + BATCH]
                # SQLite 时代外键没真正生效，老库里可能有指向已删父行的孤儿行；
                # Postgres 会直接拒绝。整批失败就退化成逐行写，把坏行挑出来报告。
                try:
                    async with dconn.begin_nested():
                        await dconn.execute(table.insert(), chunk)
                except DBAPIError as batch_err:
                    if batch_err.connection_invalidated:
                        raise
                    for row in chunk:
                        try:
                            async with dconn.begin_nested():
                                await dconn.execute(table.insert(), row)
                        except DBAPIError as row_err:
                            if row_err.connection_invalidated:
                                raise
                            detail = str(row_err.orig).splitlines()
                            reason = next((l for l in detail if l.strip()), str(batch_err.orig))[:120]
                            skipped.append(f"{table.name} id={row.get('id')}: {reason}")
            print(f"{table.name}: {len(payload)}")
            total += len(payload)

        # PostgreSQL 用序列发号；显式插入 id 不会推进序列，不修正的话下一次 INSERT 直接撞主键
        if dst.dialect.name == "postgresql":
            for table in Base.metadata.sorted_tables:
                if "id" not in table.c or table.name not in src_tables:
                    continue
                await dconn.execute(text(
                    f"SELECT setval(pg_get_serial_sequence('{table.name}', 'id'), "
                    f"GREATEST(COALESCE((SELECT MAX(id) FROM {table.name}), 1), 1), "
                    f"EXISTS (SELECT 1 FROM {table.name}))"
                ))

    await src.dispose()
    await dst.dispose()
    print(f"完成：{total} 行")
    if skipped:
        print(f"\n跳过 {len(skipped)} 行（源库里的孤儿 / 超长数据，Postgres 约束不接受）：")
        for s in skipped:
            print("  -", s)
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default="sqlite+aiosqlite:///./resume_app.db")
    ap.add_argument("--target", default=settings.database_url)
    ap.add_argument("--force", action="store_true", help="目标库非空时也执行（会清空同名表）")
    args = ap.parse_args()

    if args.target.endswith(".db") or args.target.startswith("sqlite"):
        print("target 还是一台 SQLite，没什么可迁的")
        return 1

    return asyncio.run(migrate(args.source, args.target, args.force))


if __name__ == "__main__":
    sys.exit(main())
