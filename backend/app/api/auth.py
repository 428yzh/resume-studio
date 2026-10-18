"""邮箱 + 密码注册 / 登录 / 登出 / 当前用户。邀请码注册，无邮箱验证（不接 SMTP）。"""
import asyncio
import re
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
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
from app.models.user import AuthSession, User

router = APIRouter(prefix="/api/auth", tags=["auth"])

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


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
    created_at: datetime | None = None


def _new_session(user_id: int) -> tuple[str, AuthSession]:
    token = new_session_token()
    return token, AuthSession(
        user_id=user_id,
        token_hash=hash_session_token(token),
        expires_at=utcnow() + timedelta(days=SESSION_TTL_DAYS),
    )


@router.post("/register", response_model=UserOut, status_code=201)
async def register(
    data: RegisterIn, request: Request, response: Response,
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
