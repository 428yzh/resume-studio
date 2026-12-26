import asyncio
import os

# 必须在 import 任何 app 模块之前设好：connection.py 在模块级就用 settings.database_url
# 创建 engine，默认值已经是 PostgreSQL。单测走内存 SQLite，不该要求机器上有 asyncpg。
os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///:memory:"

import pytest
import pytest_asyncio
from httpx import AsyncClient, ASGITransport
from sqlalchemy import event
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession

from app.auth import get_current_user
from app.config import settings
from app.database.connection import Base, get_db
from app.main import app
from app.models.user import User

# 测试不触发「加技能 → 被动抓面试题」的真实网络任务
settings.truth_sync_enabled = False

TEST_DATABASE_URL = "sqlite+aiosqlite:///:memory:"
TEST_USER_ID = 1


@pytest.fixture(scope="session")
def event_loop():
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


@pytest.fixture(scope="session", autouse=True)
def _detach_audit_file_handler():
    """audit.py 在 import 时就往 logs/ai_audit.log 挂了 RotatingFileHandler，
    测试跑 AI 调用会把 mock 假数据写进生产日志。测试期间摘掉，跑完还回去
    （test_ai_audit 自己挂 _Capture handler，不受影响）。"""
    from app.services import audit
    saved = list(audit.logger.handlers)
    audit.logger.handlers = []
    yield
    audit.logger.handlers = saved


@pytest_asyncio.fixture(scope="function")
async def db_session():
    engine = create_async_engine(TEST_DATABASE_URL, echo=False)

    # 与生产一致：SQLite 默认 FK 关闭，须显式开启才能测级联删除
    @event.listens_for(engine.sync_engine, "connect")
    def _set_sqlite_fk(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    testing_session = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async with testing_session() as session:
        yield session

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)

    await engine.dispose()


@pytest.fixture(autouse=True)
def _reset_auth_state(monkeypatch):
    """每个用例独立的限流窗口和默认 invite/token 配置，避免互相串味。"""
    from app import auth
    from app.config import settings

    auth._rate_hits.clear()
    monkeypatch.setattr(settings, "invite_codes", "test-invite")
    monkeypatch.setattr(settings, "extension_token", "")
    monkeypatch.setattr(settings, "session_cookie_secure", False)
    # 默认关闭邮件：测试里要发信的用例自己打开
    monkeypatch.setattr(settings, "smtp_host", "")
    monkeypatch.setattr(settings, "smtp_from", "")
    monkeypatch.setattr(settings, "smtp_user", "")
    monkeypatch.setattr(settings, "mail_dev_log", False)
    monkeypatch.setattr(settings, "app_base_url", "http://test")

    # 费曼旁听反馈默认不调真 AI；要测 reflection 帧的用例自己换掉
    from app.services import feynman as feynman_service

    async def _no_reflect(name, content):
        return {"praise": "", "listen": ""}

    monkeypatch.setattr(feynman_service, "reflect_round", _no_reflect)


@pytest_asyncio.fixture(scope="function")
async def client(db_session: AsyncSession):
    """已登录的业务端点测试客户端：直接注入 TEST_USER_ID 的用户，旧用例零改动。

    要测真实注册/登录/匿名/跨用户，用 client_factory（不覆盖 get_current_user）。
    两者不要在同一用例里混用（dependency_overrides 是全局的）。
    """
    user = User(id=TEST_USER_ID, email="test@example.com", password_hash="x")
    db_session.add(user)
    await db_session.commit()

    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = lambda: user
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac

    app.dependency_overrides.clear()


@pytest_asyncio.fixture(scope="function")
async def client_factory(db_session: AsyncSession):
    """造独立 Cookie 罐的客户端：factory() 每调一次就是一个匿名浏览器。

    走真实鉴权（注册/登录写 Cookie），用于账号与隔离测试；用完自动关闭。
    """
    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    clients: list[AsyncClient] = []

    def factory() -> AsyncClient:
        ac = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
        clients.append(ac)
        return ac

    yield factory

    for ac in clients:
        await ac.aclose()
    app.dependency_overrides.clear()
