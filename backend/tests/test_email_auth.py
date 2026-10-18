"""TC-EMAIL 系列：邮箱验证 / 找回密码（SMTP 用 monkeypatch 假发送，不真连）。"""
from datetime import timedelta

import pytest
from sqlalchemy import select

from app import auth
from app.models.user import AuthToken, User

pytestmark = pytest.mark.asyncio

EMAIL = "owner@example.com"
PASSWORD = "correct-horse-battery"
NEW_PASSWORD = "another-long-password"


async def _register(client, email=EMAIL, password=PASSWORD):
    resp = await client.post("/api/auth/register", json={
        "email": email, "password": password, "invite_code": "test-invite",
    })
    assert resp.status_code == 201, resp.text
    return resp


@pytest.fixture
def smtp_on(monkeypatch):
    """打开 SMTP + 截获发信。返回捕获列表 [(to, token), ...]。"""
    from app.config import settings

    monkeypatch.setattr(settings, "smtp_host", "smtp.example.com")
    monkeypatch.setattr(settings, "smtp_from", "noreply@example.com")

    sent: list[tuple[str, str]] = []

    async def fake_verify(to, token):
        sent.append((to, token))
        return True

    async def fake_reset(to, token):
        sent.append((to, token))
        return True

    monkeypatch.setattr("app.api.auth.send_verification_email", fake_verify)
    monkeypatch.setattr("app.api.auth.send_password_reset_email", fake_reset)
    return sent


# ─── 邮箱验证 ─────────────────────────────────────────────────

async def test_register_sends_verification_and_verify(client_factory, smtp_on):
    """TC-EMAIL-001: 注册发验证信；token 一次性，验证后 /me 为已验证"""
    client = client_factory()
    resp = await _register(client)
    assert resp.json()["email_verified"] is False
    assert len(smtp_on) == 1 and smtp_on[0][0] == EMAIL

    token = smtp_on[0][1]
    ok = await client.post("/api/auth/verify-email", json={"token": token})
    assert ok.status_code == 204
    assert (await client.get("/api/auth/me")).json()["email_verified"] is True

    again = await client.post("/api/auth/verify-email", json={"token": token})
    assert again.status_code == 400


async def test_register_without_smtp_creates_no_token(client_factory, db_session):
    """TC-EMAIL-002: 没配 SMTP 时照常注册，不建 token（也就不会出现过期链接）"""
    resp = await _register(client_factory())
    assert resp.status_code == 201
    rows = (await db_session.execute(select(AuthToken))).scalars().all()
    assert rows == []


async def test_verify_rejects_expired_token(client_factory, smtp_on, db_session):
    """TC-EMAIL-003: 过期 token 同一句 400"""
    client = client_factory()
    await _register(client)
    await db_session.execute(
        AuthToken.__table__.update().values(expires_at=auth.utcnow() - timedelta(minutes=1))
    )
    await db_session.commit()

    resp = await client.post("/api/auth/verify-email", json={"token": smtp_on[0][1]})
    assert resp.status_code == 400
    assert "无效或已过期" in resp.json()["detail"]


async def test_resend_verification(client_factory, smtp_on):
    """TC-EMAIL-004: 重发换新 token（旧的作废）；已验证/未配 SMTP 的边界"""
    client = client_factory()
    await _register(client)
    assert (await client.post("/api/auth/resend-verification")).status_code == 204
    assert len(smtp_on) == 2
    old_token, new_token = smtp_on[0][1], smtp_on[1][1]
    assert old_token != new_token

    # 旧 token 被 _issue_token 删掉了
    assert (await client.post("/api/auth/verify-email", json={"token": old_token})).status_code == 400
    assert (await client.post("/api/auth/verify-email", json={"token": new_token})).status_code == 204

    # 已验证：幂等 204，不再发信
    before = len(smtp_on)
    assert (await client.post("/api/auth/resend-verification")).status_code == 204
    assert len(smtp_on) == before


async def test_resend_rate_limit(client_factory, smtp_on):
    """TC-EMAIL-005: 重发 3 次/10 分钟后 429"""
    client = client_factory()
    await _register(client)
    for _ in range(3):
        assert (await client.post("/api/auth/resend-verification")).status_code == 204
    assert (await client.post("/api/auth/resend-verification")).status_code == 429


async def test_resend_without_smtp_503(client_factory):
    """TC-EMAIL-006: 没配 SMTP 时重发 503（前端据此隐藏入口）"""
    client = client_factory()
    await _register(client)
    resp = await client.post("/api/auth/resend-verification")
    assert resp.status_code == 503


# ─── 找回密码 ─────────────────────────────────────────────────

async def test_forgot_unknown_email_same_response_no_send(client_factory, smtp_on):
    """TC-EMAIL-007: 未注册邮箱也回同一句 200，不发信（防枚举）"""
    known = await client_factory().post(
        "/api/auth/forgot-password", json={"email": "nobody@example.com"}
    )
    assert known.status_code == 200
    assert smtp_on == []
    assert "重置链接已发送" in known.json()["message"]


async def test_forgot_then_reset_password(client_factory, smtp_on):
    """TC-EMAIL-008: 重置成功 → 旧密码失效、所有会话被踢、邮箱视为已验证"""
    client = client_factory()
    await _register(client)
    smtp_on.clear()  # 只关心重置信

    resp = await client.post("/api/auth/forgot-password", json={"email": EMAIL})
    assert resp.status_code == 200
    assert len(smtp_on) == 1
    reset_token = smtp_on[0][1]

    reset = await client.post(
        "/api/auth/reset-password", json={"token": reset_token, "password": NEW_PASSWORD}
    )
    assert reset.status_code == 204

    # 改密把当前会话一起踢掉
    assert (await client.get("/api/auth/me")).status_code == 401

    fresh = client_factory()
    old = await fresh.post("/api/auth/login", json={"email": EMAIL, "password": PASSWORD})
    assert old.status_code == 401
    ok = await fresh.post("/api/auth/login", json={"email": EMAIL, "password": NEW_PASSWORD})
    assert ok.status_code == 200
    assert ok.json()["email_verified"] is True

    # token 只能用一次
    again = await client.post(
        "/api/auth/reset-password", json={"token": reset_token, "password": "third-password"}
    )
    assert again.status_code == 400


async def test_forgot_no_smtp_no_token(client_factory, db_session):
    """TC-EMAIL-009: 没配 SMTP 时忘记密码不建 token，响应不变"""
    await _register(client_factory())
    resp = await client_factory().post("/api/auth/forgot-password", json={"email": EMAIL})
    assert resp.status_code == 200
    rows = (await db_session.execute(select(AuthToken))).scalars().all()
    assert rows == []


async def test_forgot_email_rate_limit(client_factory, smtp_on):
    """TC-EMAIL-010: 同一邮箱 15 分钟 3 次后 429"""
    await _register(client_factory())
    anon = client_factory()
    for _ in range(3):
        assert (await anon.post(
            "/api/auth/forgot-password", json={"email": EMAIL}
        )).status_code == 200
    assert (await anon.post(
        "/api/auth/forgot-password", json={"email": EMAIL}
    )).status_code == 429


async def test_reset_rejects_expired_token(client_factory, smtp_on, db_session):
    """TC-EMAIL-011: 过期重置 token 400"""
    client = client_factory()
    await _register(client)
    smtp_on.clear()
    await client.post("/api/auth/forgot-password", json={"email": EMAIL})
    await db_session.execute(
        AuthToken.__table__.update().values(expires_at=auth.utcnow() - timedelta(minutes=1))
    )
    await db_session.commit()

    resp = await client.post(
        "/api/auth/reset-password",
        json={"token": smtp_on[0][1], "password": NEW_PASSWORD},
    )
    assert resp.status_code == 400


async def test_reset_validation(client_factory, smtp_on):
    """TC-EMAIL-012: 短密码 422"""
    resp = await client_factory().post(
        "/api/auth/reset-password", json={"token": "x" * 20, "password": "short"}
    )
    assert resp.status_code == 422


async def test_verify_unknown_token(client_factory):
    """TC-EMAIL-013: 编造的 token 400"""
    resp = await client_factory().post(
        "/api/auth/verify-email", json={"token": "made-up-token-value"}
    )
    assert resp.status_code == 400


async def test_user_out_defaults_unverified(client_factory, db_session):
    """TC-EMAIL-014: /me 的 email_verified 来自列而不是默认值"""
    client = client_factory()
    await _register(client)
    user = (await db_session.execute(select(User))).scalar_one()
    assert user.email_verified_at is None
    assert user.email_verified is False
