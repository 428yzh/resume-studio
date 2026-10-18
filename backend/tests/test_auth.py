"""TC-AUTH 系列：邮箱密码账号、会话 Cookie、邀请码、限流、CSRF、迁移。"""
import json
from datetime import timedelta

import pytest
from sqlalchemy import create_engine, select, update

from app import auth
from app.database.connection import _USER_SCOPED_TABLES, _ensure_user_columns
from app.models.user import AuthSession, User

pytestmark = pytest.mark.asyncio

EMAIL = "owner@example.com"
PASSWORD = "correct-horse-battery"


async def _register(client, email=EMAIL, password=PASSWORD, invite="test-invite"):
    return await client.post("/api/auth/register", json={
        "email": email, "password": password, "invite_code": invite,
    })


# ─── 注册 ──────────────────────────────────────────────────────

async def test_register_sets_session_cookie(client_factory):
    """TC-AUTH-001: 注册成功 201 + HttpOnly 会话 Cookie，/me 立刻可用"""
    client = client_factory()
    resp = await _register(client)
    assert resp.status_code == 201
    assert resp.json()["email"] == EMAIL

    set_cookie = resp.headers["set-cookie"].lower()
    assert "rp_session=" in set_cookie
    assert "httponly" in set_cookie
    assert "samesite=lax" in set_cookie
    assert "path=/" in set_cookie

    me = await client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["email"] == EMAIL


async def test_register_closed_without_invite_codes(client_factory, monkeypatch):
    """TC-AUTH-002: INVITE_CODES 为空 = 注册关闭（403）"""
    from app.config import settings
    monkeypatch.setattr(settings, "invite_codes", "")
    resp = await _register(client_factory())
    assert resp.status_code == 403
    assert "注册暂未开放" in resp.json()["detail"]


async def test_register_rejects_wrong_invite(client_factory):
    """TC-AUTH-003: 邀请码不匹配 403"""
    resp = await _register(client_factory(), invite="wrong-code")
    assert resp.status_code == 403
    assert "邀请码无效" in resp.json()["detail"]


async def test_register_duplicate_email_case_insensitive(client_factory):
    """TC-AUTH-004: 重复邮箱 409，大小写不同也算同一个"""
    client = client_factory()
    assert (await _register(client)).status_code == 201
    dup = await _register(client_factory(), email="OWNER@Example.COM")
    assert dup.status_code == 409


async def test_register_validation_and_email_normalized(client_factory):
    """TC-AUTH-005: 短密码 / 坏邮箱 422；邮箱存库前 trim + 小写"""
    a = await _register(client_factory(), password="short")
    assert a.status_code == 422
    b = await _register(client_factory(), email="not-an-email")
    assert b.status_code == 422

    client = client_factory()
    resp = await _register(client, email="  Owner@Example.com ")
    assert resp.status_code == 201
    assert resp.json()["email"] == EMAIL


# ─── 登录 / 会话 ───────────────────────────────────────────────

async def test_login_success_and_wrong_password(client_factory):
    """TC-AUTH-006: 登录成功发 Cookie；错密码与未知邮箱同文案"""
    owner = client_factory()
    await _register(owner)

    other = client_factory()
    ok = await other.post("/api/auth/login", json={"email": EMAIL, "password": PASSWORD})
    assert ok.status_code == 200
    assert (await other.get("/api/auth/me")).status_code == 200

    bad = await client_factory().post(
        "/api/auth/login", json={"email": EMAIL, "password": "wrong-password"}
    )
    unknown = await client_factory().post(
        "/api/auth/login", json={"email": "nobody@example.com", "password": "wrong-password"}
    )
    assert bad.status_code == unknown.status_code == 401
    assert bad.json()["detail"] == unknown.json()["detail"] == "邮箱或密码错误"


async def test_me_requires_cookie(client_factory):
    """TC-AUTH-007: 无 Cookie /me 401，业务端点同样 401"""
    anon = client_factory()
    assert (await anon.get("/api/auth/me")).status_code == 401
    assert (await anon.get("/api/resumes")).status_code == 401
    assert (await anon.get("/health")).status_code == 200  # 健康检查仍公开


async def test_logout_revokes_session(client_factory, db_session):
    """TC-AUTH-008: 登出删会话行 + 清 Cookie，/me 立刻 401"""
    client = client_factory()
    await _register(client)
    resp = await client.post("/api/auth/logout")
    assert resp.status_code == 204

    assert (await client.get("/api/auth/me")).status_code == 401
    rows = (await db_session.execute(select(AuthSession))).scalars().all()
    assert rows == []


async def test_expired_session_rejected(client_factory, db_session):
    """TC-AUTH-009: 过期会话 401"""
    client = client_factory()
    await _register(client)
    await db_session.execute(update(AuthSession).values(
        expires_at=auth.utcnow() - timedelta(minutes=1)
    ))
    await db_session.commit()
    assert (await client.get("/api/auth/me")).status_code == 401


# ─── 限流 / CSRF / 扩展 ───────────────────────────────────────

async def test_login_rate_limit(client_factory):
    """TC-AUTH-010: 同一 IP 1 分钟 10 次登录后 429 + Retry-After"""
    client = client_factory()
    for _ in range(10):
        resp = await client.post(
            "/api/auth/login", json={"email": EMAIL, "password": "whatever1"}
        )
        assert resp.status_code == 401
    blocked = await client.post(
        "/api/auth/login", json={"email": EMAIL, "password": "whatever1"}
    )
    assert blocked.status_code == 429
    assert "Retry-After" in blocked.headers


async def test_csrf_origin_guard(client_factory):
    """TC-AUTH-011: 跨站 Origin 的写请求 403；同源放行"""
    client = client_factory()
    cross = await client.post(
        "/api/auth/login",
        json={"email": EMAIL, "password": "whatever1"},
        headers={"Origin": "http://evil.example"},
    )
    assert cross.status_code == 403

    same = await client.post(
        "/api/auth/login",
        json={"email": EMAIL, "password": "whatever1"},
        headers={"Origin": "http://test"},
    )
    assert same.status_code == 401  # 过了 CSRF，止于密码错误


async def test_extension_token_only_on_jd_endpoints(client_factory, db_session, monkeypatch):
    """TC-AUTH-012: 扩展 token 只在两个 JD 端点生效，且落到首个用户"""
    from app.config import settings

    async def fake_analyze(text):
        return {}

    monkeypatch.setattr(settings, "extension_token", "ext-secret")
    monkeypatch.setattr("app.api.jd_analysis.analyze_jd", fake_analyze)

    owner = User(email=EMAIL, password_hash="x")
    db_session.add(owner)
    await db_session.commit()
    await db_session.refresh(owner)

    client = client_factory()
    jd = await client.post(
        "/api/jd/from-boss",
        json={"job_url": "https://www.zhipin.com/job/1", "jd_text": "招前端"},
        headers={"X-Extension-Token": "ext-secret"},
    )
    assert jd.status_code == 200

    # 非扩展端点不带 Cookie 仍然 401
    assert (await client.get(
        "/api/resumes", headers={"X-Extension-Token": "ext-secret"}
    )).status_code == 401
    # token 错也 401
    assert (await client_factory().post(
        "/api/jd/from-boss",
        json={"job_url": "https://www.zhipin.com/job/2", "jd_text": "招前端"},
        headers={"X-Extension-Token": "wrong"},
    )).status_code == 401


# ─── 密码哈希 / 迁移 ─────────────────────────────────────────

async def test_password_hash_roundtrip():
    """TC-AUTH-013: scrypt 自描述格式、坏格式返回 False、每次加盐不同"""
    encoded = auth.hash_password(PASSWORD)
    assert encoded.startswith("scrypt$16384$8$1$")
    assert auth.verify_password(PASSWORD, encoded)
    assert not auth.verify_password("wrong", encoded)
    assert not auth.verify_password(PASSWORD, "not-a-valid-hash")
    assert auth.hash_password(PASSWORD) != encoded


async def test_ensure_user_columns_idempotent():
    """TC-AUTH-014: 老库补 user_id 列 + 索引，重复执行不报错"""
    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        for table in _USER_SCOPED_TABLES:
            conn.exec_driver_sql(f"CREATE TABLE {table} (id INTEGER PRIMARY KEY)")
        _ensure_user_columns(conn)
        _ensure_user_columns(conn)

        for table in _USER_SCOPED_TABLES:
            cols = {row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({table})")}
            assert "user_id" in cols, table
            indexes = {row[1] for row in conn.exec_driver_sql(f"PRAGMA index_list({table})")}
            assert f"ix_{table}_user_id" in indexes, table


async def test_user_password_hash_not_plaintext():
    """TC-AUTH-015: 库里存的不是明文密码"""
    encoded = auth.hash_password(PASSWORD)
    assert PASSWORD not in encoded
    assert json.dumps(encoded)  # 可序列化（String 列）
