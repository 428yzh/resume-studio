from urllib.parse import urlsplit, urlunsplit

from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy import event

from app.config import settings


def _normalize_db_url(url: str) -> str:
    """Windows 上 localhost 先解析到 ::1；Docker 的 5432 只发布在 IPv4，
    asyncpg 首次连接会在 ::1 上卡约 21 秒才回退到 127.0.0.1。loopback 一律走 IPv4。"""
    if not url.startswith(("postgresql+asyncpg://", "postgresql://")):
        return url
    parts = urlsplit(url)
    if parts.hostname != "localhost":
        return url
    userinfo, sep, hostport = parts.netloc.rpartition("@")
    hostport = "127.0.0.1" + hostport[len("localhost"):]
    return urlunsplit((parts.scheme, f"{userinfo}{sep}{hostport}", parts.path, parts.query, parts.fragment))


engine = create_async_engine(_normalize_db_url(settings.database_url), echo=False, pool_pre_ping=True)


# SQLite 默认关闭外键约束，ondelete="CASCADE" 不会生效 → 删父记录会留孤儿行。
# 每个连接开启 FK，级联删除才真正工作。PostgreSQL 默认开外键，不用处理。
if settings.database_url.startswith("sqlite"):
    @event.listens_for(engine.sync_engine, "connect")
    def _set_sqlite_fk(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

_IS_SQLITE = settings.database_url.startswith("sqlite")

async_session = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


# 有 user_id 的 7 张根表（子表通过父记录继承归属）。
# 新库由 create_all 建列；老库靠 _ensure_user_columns 补，两边的列名/索引名必须一致。
_USER_SCOPED_TABLES = (
    "resumes", "jd_analyses", "skills", "jobs",
    "questions", "quiz_sessions", "feynman_topics",
)


def _ensure_user_columns(conn) -> None:
    """幂等迁移：老库补 user_id 列 + 索引（SQLite ALTER 补不了外键，所以 user_id 无 FK）。"""
    for table in _USER_SCOPED_TABLES:
        cols = {row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({table})")}
        if "user_id" not in cols:
            conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN user_id INTEGER")
        conn.exec_driver_sql(
            f"CREATE INDEX IF NOT EXISTS ix_{table}_user_id ON {table} (user_id)"
        )


def _ensure_column(conn, table: str, column: str, ddl: str) -> None:
    """幂等补列。表名/列名都是代码里的常量，无注入面。"""
    cols = {row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({table})")}
    if not cols:  # 表还不存在（create_all 会建）：没有可补的列
        return
    if column not in cols:
        conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {ddl}")


def _ensure_index(conn, table: str, index: str, column: str) -> None:
    """表存在才建索引（老库/测试最小 schema 可能还没这张表）。"""
    cols = {row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({table})")}
    if cols:
        conn.exec_driver_sql(f"CREATE INDEX IF NOT EXISTS {index} ON {table} ({column})")


def _ensure_new_columns(conn) -> None:
    """账号 / 学习数据 / 简历岗位版本新增的列（新库 create_all 已建，老库在这里补）。"""
    _ensure_column(conn, "users", "email_verified_at", "email_verified_at DATETIME")
    _ensure_column(conn, "skills", "completed_units", "completed_units TEXT")
    _ensure_column(conn, "skills", "questions_synced_at", "questions_synced_at DATETIME")
    _ensure_column(conn, "skill_notes", "sticky", "sticky TEXT DEFAULT ''")
    _ensure_column(conn, "resumes", "parent_resume_id", "parent_resume_id INTEGER")
    _ensure_column(conn, "resumes", "jd_analysis_id", "jd_analysis_id INTEGER")
    _ensure_column(conn, "feynman_topics", "mentioned_points", "mentioned_points TEXT")
    _ensure_column(conn, "feynman_topics", "pending_terms", "pending_terms TEXT")
    _ensure_column(conn, "truth_questions", "source_question_id", "source_question_id VARCHAR(40)")
    _ensure_column(conn, "interview_posts", "source", "source VARCHAR(30) DEFAULT 'mianshiya'")
    _ensure_column(conn, "truth_questions", "favorite", "favorite BOOLEAN DEFAULT 0")
    _ensure_column(conn, "truth_questions", "familiar", "familiar BOOLEAN DEFAULT 0")
    _ensure_column(conn, "truth_questions", "difficulty", "difficulty VARCHAR(10) DEFAULT 'medium'")
    _ensure_column(conn, "truth_questions", "note", "note TEXT DEFAULT ''")
    _ensure_column(conn, "truth_questions", "review_due", "review_due DATETIME")
    _ensure_column(conn, "truth_questions", "review_interval", "review_interval INTEGER DEFAULT 0")
    _ensure_column(conn, "truth_questions", "review_ease", "review_ease FLOAT DEFAULT 2.5")
    _ensure_column(conn, "truth_questions", "review_count", "review_count INTEGER DEFAULT 0")
    _ensure_column(conn, "truth_questions", "last_reviewed_at", "last_reviewed_at DATETIME")
    _ensure_column(conn, "feynman_problems", "node_id", "node_id VARCHAR(20)")
    _ensure_column(conn, "feynman_problems", "dimension", "dimension VARCHAR(30) DEFAULT ''")
    _ensure_index(conn, "truth_questions", "ix_truth_questions_source_question_id", "source_question_id")
    _ensure_index(conn, "truth_questions", "ix_truth_questions_favorite", "favorite")
    _ensure_index(conn, "truth_questions", "ix_truth_questions_familiar", "familiar")
    _ensure_index(conn, "truth_questions", "ix_truth_questions_difficulty", "difficulty")
    _ensure_index(conn, "truth_questions", "ix_truth_questions_review_due", "review_due")
    _ensure_index(conn, "interview_posts", "ix_interview_posts_source", "source")
    _ensure_index(conn, "feynman_problems", "ix_feynman_problems_node_id", "node_id")
    conn.exec_driver_sql(
        "CREATE INDEX IF NOT EXISTS ix_resumes_parent_resume_id ON resumes (parent_resume_id)"
    )
    conn.exec_driver_sql(
        "CREATE INDEX IF NOT EXISTS ix_resumes_jd_analysis_id ON resumes (jd_analysis_id)"
    )


def _drop_obsolete_tables(conn) -> None:
    """设置页 2026-10-14 已整套下掉；老库里残留的 app_settings 空表不再需要。"""
    conn.exec_driver_sql("DROP TABLE IF EXISTS app_settings")


async def get_db():
    async with async_session() as session:
        try:
            yield session
        finally:
            await session.close()


async def init_db():
    async with engine.begin() as conn:
        from app.models.user import (  # noqa
            User, AuthSession, AuthToken, CdkCode, CdkRedemption, UsageEvent,
        )
        from app.models.resume import Resume  # noqa
        from app.models.template import ResumeTemplate  # noqa
        from app.models.jd_analysis import JDAnalysis  # noqa
        from app.models.job import Job  # noqa
        from app.models.skill import Skill, LearningResource, InterviewQuestion, SkillNote  # noqa
        from app.models.quiz import Question, QuizSession, QuizAnswer  # noqa
        from app.models.truth import InterviewPost, TruthQuestion  # noqa
        from app.models.feynman import (  # noqa
            FeynmanTopic, FeynmanMessage, FeynmanProblem, FeynmanRubricEvidence, FeynmanQuestion,
        )
        from app.models.ai_cache import AiCache  # noqa
        from app.models.study import StudyBucket  # noqa
        await conn.run_sync(Base.metadata.create_all)
        await conn.run_sync(_drop_obsolete_tables)

        from sqlalchemy import text
        # 老库的站主账号补成 vip，UI 才不会把「不限额度」的人显示成体验版
        await conn.execute(
            text("UPDATE users SET plan = 'vip' WHERE id = :owner"),
            {"owner": settings.owner_user_id},
        )

        # 老库（上线前的 SQLite 文件）补列；新库（含 Postgres）由 create_all 一次建全，无需补。
        # 这些迁移用了 PRAGMA / 「忽略重复列」的写法，都是 SQLite 方言，Postgres 上跑会报错。
        if not _IS_SQLITE:
            return
        await conn.run_sync(_ensure_user_columns)
        await conn.run_sync(_ensure_new_columns)

        # 只吞 "duplicate column" 这一种 OperationalError；写错表名/库被锁等真问题必须炸出来
        from sqlalchemy.exc import OperationalError
        try:
            await conn.execute(text(
                "ALTER TABLE feynman_topics ADD COLUMN weak_points TEXT"
            ))
        except OperationalError:
            pass  # column already exists
        try:
            await conn.execute(text(
                "ALTER TABLE feynman_topics ADD COLUMN knowledge_points TEXT"
            ))
        except OperationalError:
            pass  # column already exists
        try:
            await conn.execute(text(
                "ALTER TABLE feynman_topics ADD COLUMN covered_points TEXT"
            ))
        except OperationalError:
            pass  # column already exists
        try:
            await conn.execute(text(
                "ALTER TABLE skills ADD COLUMN knowledge_graph TEXT"
            ))
        except OperationalError:
            pass  # column already exists
        try:
            await conn.execute(text(
                "ALTER TABLE skills ADD COLUMN self_assessment TEXT"
            ))
        except OperationalError:
            pass  # column already exists
        try:
            await conn.execute(text(
                "ALTER TABLE users ADD COLUMN plan VARCHAR(20) NOT NULL DEFAULT 'trial'"
            ))
        except OperationalError:
            pass  # column already exists
        try:
            await conn.execute(text(
                "ALTER TABLE skills ADD COLUMN updated_at DATETIME"
            ))
        except OperationalError:
            pass  # column already exists
        try:
            await conn.execute(text(
                "ALTER TABLE questions ADD COLUMN node_id VARCHAR(20) DEFAULT ''"
            ))
        except OperationalError:
            pass  # column already exists
        try:
            await conn.execute(text(
                "ALTER TABLE jobs ADD COLUMN posted_at VARCHAR(10)"
            ))
        except OperationalError:
            pass  # column already exists
