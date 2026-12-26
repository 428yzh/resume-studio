"""邮箱 + 密码注册 / 登录 / 登出 / 当前用户 + 邮箱验证 / 找回密码。

邀请码注册；邮箱验证不挡登录（只影响横幅提示和找回密码的可靠性）。
"""
import asyncio
import re
from datetime import datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import (
    SESSION_COOKIE_NAME, SESSION_TTL_DAYS, check_rate_limit, claim_legacy_rows,
    clear_session_cookie, client_ip, get_current_user, hash_password, hash_session_token,
    new_session_token, set_session_cookie, utcnow, verify_invite_code, verify_password,
    _DUMMY_HASH,
)
from app.database.connection import get_db
from app.models.user import AuthSession, AuthToken, CdkCode, CdkRedemption, User
from app.services import quota
from app.services.email_service import (
    email_configured, send_password_reset_email, send_verification_email,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

EMAIL_VERIFY_TTL = timedelta(hours=24)
PASSWORD_RESET_TTL = timedelta(hours=1)


def _normalize_email(v: str) -> str:
    v = v.strip().lower()
    if not _EMAIL_RE.match(v):
        raise ValueError("邮箱格式不正确")
    return v


class RegisterIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=8, max_length=128)
    invite_code: str = Field(min_length=1, max_length=200)

    @field_validator("email")
    @classmethod
    def _valid_email(cls, v: str) -> str:
        return _normalize_email(v)


class LoginIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def _valid_email(cls, v: str) -> str:
        return _normalize_email(v)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    # trial = 体验版（有额度）；vip = 兑换码解锁全部功能。站主账号也按 vip 展示
    plan: str = "trial"
    # 模型上的 property（email_verified_at is not None），不落库
    email_verified: bool = False
    # 站主（OWNER_USER_ID）：前端据此显示管理后台入口
    is_owner: bool = False
    created_at: datetime | None = None


class RedeemIn(BaseModel):
    code: str = Field(min_length=4, max_length=64)


class TokenIn(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class ForgotPasswordIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)

    @field_validator("email")
    @classmethod
    def _valid_email(cls, v: str) -> str:
        return _normalize_email(v)


class ResetPasswordIn(BaseModel):
    token: str = Field(min_length=10, max_length=200)
    password: str = Field(min_length=8, max_length=128)


def _new_session(user_id: int) -> tuple[str, AuthSession]:
    token = new_session_token()
    return token, AuthSession(
        user_id=user_id,
        token_hash=hash_session_token(token),
        expires_at=utcnow() + timedelta(days=SESSION_TTL_DAYS),
    )


async def _issue_token(
    db: AsyncSession, user_id: int, kind: str, ttl: timedelta,
) -> str:
    """发一个一次性 token：同一用户同一 kind 只留最新一条。返回明文（只进邮件）。"""
    await db.execute(delete(AuthToken).where(
        AuthToken.user_id == user_id, AuthToken.kind == kind,
    ))
    raw = new_session_token()
    db.add(AuthToken(
        user_id=user_id,
        kind=kind,
        token_hash=hash_session_token(raw),
        expires_at=utcnow() + ttl,
    ))
    await db.commit()
    return raw


async def _valid_token(db: AsyncSession, raw: str, kind: str) -> AuthToken:
    """未使用且未过期；其余一律同一句 400，不区分「不存在 / 过期 / 用过」。"""
    token = (await db.execute(select(AuthToken).where(
        AuthToken.token_hash == hash_session_token(raw),
        AuthToken.kind == kind,
        AuthToken.used_at.is_(None),
        AuthToken.expires_at > utcnow(),
    ))).scalar_one_or_none()
    if not token:
        raise HTTPException(status_code=400, detail="链接无效或已过期")
    return token


async def _queue_verification(
    db: AsyncSession, background: BackgroundTasks, user: User,
) -> None:
    if not email_configured():
        return
    raw = await _issue_token(db, user.id, "verify", EMAIL_VERIFY_TTL)
    background.add_task(send_verification_email, user.email, raw)


@router.post("/register", response_model=UserOut, status_code=201)
async def register(
    data: RegisterIn, request: Request, response: Response,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    check_rate_limit("register", client_ip(request), 5)
    verify_invite_code(data.invite_code)

    existing = (await db.execute(
        select(User).where(User.email == data.email)
    )).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=409, detail="该邮箱已注册")

    # 首个用户 = owner：注册事务里顺手接管账号系统上线前的存量行
    is_first = (await db.execute(select(func.count()).select_from(User))).scalar_one() == 0
    user = User(
        email=data.email,
        password_hash=await asyncio.to_thread(hash_password, data.password),
        plan="vip" if is_first else "trial",
    )
    db.add(user)
    try:
        await db.flush()  # 拿到 user.id
        if is_first:
            await claim_legacy_rows(db, user.id)
        token, session = _new_session(user.id)
        db.add(session)
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=409, detail="该邮箱已注册")

    await db.refresh(user)
    set_session_cookie(response, token)
    # 发信失败不影响注册；没配 SMTP 就连 token 也不建
    await _queue_verification(db, background, user)
    return user


@router.post("/login", response_model=UserOut)
async def login(
    data: LoginIn, request: Request, response: Response,
    db: AsyncSession = Depends(get_db),
):
    check_rate_limit("login", client_ip(request), 10)

    user = (await db.execute(
        select(User).where(User.email == data.email)
    )).scalar_one_or_none()
    if not user:
        # 未知邮箱也跑一次 scrypt，响应时间与「密码错」一致
        await asyncio.to_thread(verify_password, data.password, _DUMMY_HASH)
        raise HTTPException(status_code=401, detail="邮箱或密码错误")

    if not await asyncio.to_thread(verify_password, data.password, user.password_hash):
        raise HTTPException(status_code=401, detail="邮箱或密码错误")

    await db.execute(delete(AuthSession).where(
        AuthSession.user_id == user.id,
        AuthSession.expires_at <= utcnow(),
    ))
    token, session = _new_session(user.id)
    db.add(session)
    await db.commit()
    set_session_cookie(response, token)
    return user


@router.post("/logout", status_code=204)
async def logout(request: Request, db: AsyncSession = Depends(get_db)):
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if token:
        await db.execute(delete(AuthSession).where(
            AuthSession.token_hash == hash_session_token(token)
        ))
        await db.commit()
    resp = Response(status_code=204)
    clear_session_cookie(resp)
    return resp


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user)):
    return user


@router.get("/quota")
async def my_quota(
    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user),
):
    return await quota.summary(db, user)


@router.post("/redeem", response_model=UserOut)
async def redeem(
    data: RedeemIn,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """CDK 兑换码解锁 VIP。一个码每个账号只能兑一次，用完 / 过期都报同一句。"""
    code = data.code.strip().upper()
    row = (await db.execute(select(CdkCode).where(CdkCode.code == code))).scalar_one_or_none()
    if (
        not row
        or row.used_count >= row.max_uses
        or (row.expires_at and row.expires_at < utcnow())
    ):
        raise HTTPException(status_code=400, detail="兑换码无效或已用完")
    if user.plan == "vip":
        raise HTTPException(status_code=400, detail="当前已经是 VIP，无需重复兑换")
    used = (await db.execute(
        select(CdkRedemption).where(
            CdkRedemption.code_id == row.id, CdkRedemption.user_id == user.id,
        )
    )).scalar_one_or_none()
    if used:
        raise HTTPException(status_code=400, detail="你已经兑换过这个兑换码")

    row.used_count += 1
    user.plan = "vip"
    db.add(CdkRedemption(code_id=row.id, user_id=user.id))
    await db.commit()
    await db.refresh(user)
    return user


# ─── 邮箱验证 / 找回密码 ──────────────────────────────────────

@router.post("/verify-email", status_code=204)
async def verify_email(data: TokenIn, db: AsyncSession = Depends(get_db)):
    token = await _valid_token(db, data.token, "verify")
    user = await db.get(User, token.user_id)
    if not user:
        raise HTTPException(status_code=400, detail="链接无效或已过期")
    token.used_at = utcnow()
    if user.email_verified_at is None:
        user.email_verified_at = utcnow()
    await db.commit()
    return Response(status_code=204)


@router.post("/resend-verification", status_code=204)
async def resend_verification(
    background: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """已登录用户重发验证信。3 次/10 分钟，防拿别人账号刷邮件。"""
    if user.email_verified_at is not None:
        return Response(status_code=204)
    check_rate_limit("resend-verify", str(user.id), 3, 600)
    if not email_configured():
        raise HTTPException(status_code=503, detail="邮件服务暂未配置")
    await _queue_verification(db, background, user)
    return Response(status_code=204)


@router.post("/forgot-password")
async def forgot_password(
    data: ForgotPasswordIn, request: Request, background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    """无论邮箱是否存在都回同一句：不泄露注册信息，也不透露 SMTP 配置。"""
    check_rate_limit("forgot-ip", client_ip(request), 10)
    check_rate_limit("forgot-email", data.email, 3, 900)

    user = (await db.execute(
        select(User).where(User.email == data.email)
    )).scalar_one_or_none()
    if user and email_configured():
        raw = await _issue_token(db, user.id, "reset", PASSWORD_RESET_TTL)
        background.add_task(send_password_reset_email, user.email, raw)
    return {"message": "如果该邮箱已注册，重置链接已发送，请查收邮件"}


@router.post("/reset-password", status_code=204)
async def reset_password(data: ResetPasswordIn, db: AsyncSession = Depends(get_db)):
    token = await _valid_token(db, data.token, "reset")
    user = await db.get(User, token.user_id)
    if not user:
        raise HTTPException(status_code=400, detail="链接无效或已过期")

    user.password_hash = await asyncio.to_thread(hash_password, data.password)
    # 能收到重置邮件 = 邮箱归本人；顺手补上验证状态
    if user.email_verified_at is None:
        user.email_verified_at = utcnow()
    token.used_at = utcnow()
    # 改密后所有旧会话失效（包括当前浏览器）
    await db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
    await db.commit()
    return Response(status_code=204)
