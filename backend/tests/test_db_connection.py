"""DB URL 规范化：Windows 下 localhost 会先走 ::1，Docker IPv4 端口首连要卡 21 秒。"""
from app.database.connection import _normalize_db_url


def test_localhost_is_rewritten_to_ipv4():
    assert (
        _normalize_db_url("postgresql+asyncpg://u:p@localhost:5432/db")
        == "postgresql+asyncpg://u:p@127.0.0.1:5432/db"
    )
    assert (
        _normalize_db_url("postgresql://u:p@localhost/db?ssl=disable")
        == "postgresql://u:p@127.0.0.1/db?ssl=disable"
    )


def test_non_loopback_and_sqlite_untouched():
    for url in (
        "postgresql+asyncpg://u:p@postgres:5432/db",
        "postgresql+asyncpg://u:localhost@db.example.com:5432/db",  # 密码里含 localhost 不能改
        "sqlite+aiosqlite:///./test.db",
    ):
        assert _normalize_db_url(url) == url
