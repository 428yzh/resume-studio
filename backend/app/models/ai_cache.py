from sqlalchemy import Column, DateTime, Integer, String, Text, UniqueConstraint, func

from app.database.connection import Base


class AiCache(Base):
    """AI 结果的通用缓存（讲解 / 线索 / 关键词 / JD 面试题）。

    key 由前端定义（含 skillId / 技术名 / 等级），值原样存原样取。
    按 user 隔离：同一 key 不同用户互不可见。
    """

    __tablename__ = "ai_cache"
    __table_args__ = (UniqueConstraint("user_id", "cache_key", name="uq_ai_cache_user_key"),)

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, nullable=False, index=True)
    cache_key = Column(String(255), nullable=False)
    value = Column(Text, nullable=False)
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())
