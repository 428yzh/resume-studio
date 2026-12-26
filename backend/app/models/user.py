from sqlalchemy import Column, Integer, String, DateTime, UniqueConstraint, func
from app.config import settings
from app.database.connection import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, autoincrement=True)
    email = Column(String(254), nullable=False, unique=True, index=True)  # 入库前统一 strip+lower
    password_hash = Column(String(255), nullable=False)  # scrypt$n$r$p$salt$hash
    # trial = 体验版（有额度）；vip = 兑换码解锁全部功能
    plan = Column(String(20), nullable=False, default="trial")
    # NULL = 还没验证过邮箱。邀请码阶段不挡登录，只影响横幅提示 / 找回密码的可靠性
    email_verified_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    @property
    def email_verified(self) -> bool:
        return self.email_verified_at is not None

    @property
    def is_owner(self) -> bool:
        """站主 = 配置里的 OWNER_USER_ID（默认第一个注册用户）。管理后台用它开门。"""
        return self.id == settings.owner_user_id


class AuthSession(Base):
    """服务端会话：库里只存 token 的 sha256，Cookie 里才是原文。

    user_id 不建外键：老库的 ALTER TABLE 补不了外键约束，且本阶段不做删号，
    所有库（新建 / 迁移）结构保持一致更重要。
    """

    __tablename__ = "auth_sessions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, nullable=False, index=True)
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    expires_at = Column(DateTime, nullable=False, index=True)
    created_at = Column(DateTime, server_default=func.now())


class AuthToken(Base):
    """邮箱验证 / 找回密码的一次性 token。库里只存 sha256，明文只出现在邮件链接里。

    kind: "verify" | "reset"。同一用户同一 kind 只保留一条（发新的先删旧的）。
    """

    __tablename__ = "auth_tokens"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, nullable=False, index=True)
    kind = Column(String(20), nullable=False, index=True)
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    expires_at = Column(DateTime, nullable=False)
    used_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())


class CdkCode(Base):
    """VIP 兑换码。max_uses=1 即一次性；used_count 在兑换事务里 +1。"""

    __tablename__ = "cdk_codes"

    id = Column(Integer, primary_key=True, autoincrement=True)
    code = Column(String(64), nullable=False, unique=True, index=True)
    kind = Column(String(20), nullable=False, default="vip")
    max_uses = Column(Integer, nullable=False, default=1)
    used_count = Column(Integer, nullable=False, default=0)
    expires_at = Column(DateTime, nullable=True)
    note = Column(String(200), default="")
    created_at = Column(DateTime, server_default=func.now())


class CdkRedemption(Base):
    __tablename__ = "cdk_redemptions"
    __table_args__ = (UniqueConstraint("code_id", "user_id", name="uq_cdk_redemption_user"),)

    id = Column(Integer, primary_key=True, autoincrement=True)
    code_id = Column(Integer, nullable=False, index=True)
    user_id = Column(Integer, nullable=False, index=True)
    created_at = Column(DateTime, server_default=func.now())


class UsageEvent(Base):
    """按次计费的 AI 动作（润色 / 深入知识点）。能直接从业务表数出来的额度不用这张表。"""

    __tablename__ = "usage_events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, nullable=False, index=True)
    kind = Column(String(30), nullable=False, index=True)
    created_at = Column(DateTime, server_default=func.now())
