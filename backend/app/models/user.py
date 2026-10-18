from sqlalchemy import Column, Integer, String, DateTime, func
from app.database.connection import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, autoincrement=True)
    email = Column(String(254), nullable=False, unique=True, index=True)  # 入库前统一 strip+lower
    password_hash = Column(String(255), nullable=False)  # scrypt$n$r$p$salt$hash
    # NULL = 还没验证过邮箱。邀请码阶段不挡登录，只影响横幅提示 / 找回密码的可靠性
    email_verified_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    @property
    def email_verified(self) -> bool:
        return self.email_verified_at is not None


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
