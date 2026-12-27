"""迁移脚本必须加载与 init_db 同一套模型 —— 漏一个模型，对应表既不会在 PG 建出来也不会搬数据。"""
import subprocess
import sys
from pathlib import Path


def test_migrate_load_models_matches_all_tables():
    backend = Path(__file__).resolve().parents[1]
    code = (
        "import asyncio, importlib.util\n"
        "spec = importlib.util.spec_from_file_location('mig', 'scripts/migrate_sqlite_to_pg.py')\n"
        "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)\n"
        "asyncio.run(m._load_models())\n"
        "from app.database.connection import Base\n"
        "print('\\n'.join(sorted(Base.metadata.tables)))\n"
    )
    # 子进程跑：pytest 里 conftest 可能已经 import 过全部模型，测不出脚本自己漏导入
    out = subprocess.run(
        [sys.executable, "-c", code], cwd=backend, capture_output=True, text=True, check=True
    ).stdout.split()
    expected = {
        "ai_cache", "feynman_topics", "feynman_messages", "feynman_rubric_evidence",
        "feynman_problems", "feynman_questions", "jd_analyses", "jobs", "questions",
        "quiz_sessions", "quiz_answers", "resumes", "skills", "learning_resources",
        "skill_notes", "skill_annotations", "interview_questions", "study_bucket",
        "templates", "interview_posts", "truth_questions", "users", "auth_sessions",
        "auth_tokens", "cdk_codes", "cdk_redemptions", "usage_events",
    }
    assert set(out) == expected
