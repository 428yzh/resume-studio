"""邮箱密码账号：密码哈希、服务端会话、邀请码、归属校验、登录限流。

会话不用 JWT：token 是 256 位随机串，库里只存 sha256；登出即删行，可即时吊销。
Cookie 是同源 HttpOnly，SSE / 上传 / 裸 fetch 都会自动带上，前端不用管 token。
"""
import asyncio
import base64
import hashlib
import hmac
import secrets
import time
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database.connection import get_db
from app.models.user import AuthSession, User
from app.models.resume import Resume
from app.models.jd_analysis import JDAnalysis
from app.models.skill import Skill
from app.models.job import Job
from app.models.quiz import Question, QuizSession
from app.services.ai_gate import current_user_id
from app.models.feynman import FeynmanTopic

SESSION_COOKIE_NAME = "rp_session"
SESSION_TTL_DAYS = 30

_SCRYPT_N, _SCRYPT_R, _SCRYPT_P, _SCRYPT_DKLEN = 2**14, 8, 1, 32
_SCRYPT_MAXMEM = 64 * 1024 * 1024

# BOSS 扩展带不了 HttpOnly Cookie，只给这两个端点开 token 通道（见 background.js）
_EXTENSION_PATHS = {"/api/jd/from-boss", "/api/jd/by-url/summary"}

# 首个用户要接管的存量行（账号系统上线前 user_id 全是 NULL）
_LEGACY_OWNED_MODELS = (
    Resume, JDAnalysis, Skill, Job, Question, QuizSession, FeynmanTopic,
)


def utcnow() -> datetime:
    """SQLite 里存的是不带时区的 UTC，比较时也须是 naive UTC。"""
    return datetime.now(timezone.utc).replace(tzinfo=None)


# ─── 密码 ──────────────────────────────────────────────────────

def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode(), salt=salt, n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P,
        dklen=_SCRYPT_DKLEN, maxmem=_SCRYPT_MAXMEM,
    )
    enc = lambda b: base64.b64encode(b).decode()  # noqa: E731
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${enc(salt)}${enc(digest)}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        algo, n, r, p, salt_b64, hash_b64 = encoded.split("$")
        if algo != "scrypt":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(hash_b64)
        actual = hashlib.scrypt(
            password.encode(), salt=salt, n=int(n), r=int(r), p=int(p),
            dklen=len(expected), maxmem=_SCRYPT_MAXMEM,
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


# 未知邮箱也跑一次 scrypt：否则「查无此人」秒回、「密码错」慢 40ms，可被枚举账号
_DUMMY_HASH = hash_password("dummy-password-for-timing")


# ─── 会话 ──────────────────────────────────────────────────────

def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        SESSION_COOKIE_NAME, token,
        max_age=SESSION_TTL_DAYS * 86400,
        httponly=True, samesite="lax",
        secure=settings.session_cookie_secure, path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        SESSION_COOKIE_NAME, path="/",
        samesite="lax", secure=settings.session_cookie_secure,
    )


def verify_invite_code(code: str) -> None:
    codes = [c.strip() for c in settings.invite_codes.split(",") if c.strip()]
    if not codes:
        raise HTTPException(status_code=403, detail="注册暂未开放")
    if not any(hmac.compare_digest(code.encode(), c.encode()) for c in codes):
        raise HTTPException(status_code=403, detail="邀请码无效")


# ─── 限流（仅登录/注册；单进程内存，够用即可） ─────────────────

_rate_hits: dict[tuple[str, str], tuple[float, int]] = {}


def client_ip(request: Request) -> str:
    # 生产走 uvicorn --proxy-headers，这里才是真实 IP；否则是 nginx 容器 IP
    return request.client.host if request.client else "unknown"


def check_rate_limit(scope: str, ip: str, limit: int, window: int = 60) -> None:
    # ponytail: 单进程内存固定窗口；多 worker / 多实例时换 Redis 或 DB 计数
    now = time.monotonic()
    key = (scope, ip)
    start, count = _rate_hits.get(key, (now, 0))
    if now - start >= window:
        start, count = now, 0
    count += 1
    _rate_hits[key] = (start, count)
    if count > limit:
        retry_after = max(1, int(window - (now - start)) + 1)
        raise HTTPException(
            status_code=429, detail="请求过于频繁，请稍后再试",
            headers={"Retry-After": str(retry_after)},
        )


# ─── 鉴权 / 归属 ───────────────────────────────────────────────

async def get_current_user(
    request: Request, db: AsyncSession = Depends(get_db),
) -> User:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if token:
        user = (await db.execute(
            select(User)
            .join(AuthSession, AuthSession.user_id == User.id)
            .where(
                AuthSession.token_hash == hash_session_token(token),
                AuthSession.expires_at > utcnow(),
            )
        )).scalar_one_or_none()
        if user:
            current_user_id.set(user.id)
            return user
        raise HTTPException(status_code=401, detail="未登录或会话已过期")

    ext = request.headers.get("x-extension-token", "")
    if (
        settings.extension_token and ext
        and request.url.path in _EXTENSION_PATHS
        and hmac.compare_digest(ext.encode(), settings.extension_token.encode())
    ):
        user = (await db.execute(
            select(User).order_by(User.id).limit(1)
        )).scalar_one_or_none()
        if user:
            current_user_id.set(user.id)
            return user
    raise HTTPException(status_code=401, detail="未登录或会话已过期")


async def owned_or_404(
    db: AsyncSession, model, obj_id: int, user_id: int, detail: str = "资源不存在",
):
    """按 id + 归属取一条；别人的记录统一当不存在（404 不泄露存在性）。"""
    obj = (await db.execute(
        select(model).where(model.id == obj_id, model.user_id == user_id)
    )).scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=404, detail=detail)
    return obj


async def claim_legacy_rows(db: AsyncSession, user_id: int) -> None:
    """第一个注册用户接管账号系统上线前的全部存量数据（templates 是全局的，不动）。"""
    for model in _LEGACY_OWNED_MODELS:
        await db.execute(
            update(model).where(model.user_id.is_(None)).values(user_id=user_id)
        )
