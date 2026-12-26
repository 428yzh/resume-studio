"""学习记录：按 (用户, 日期, bucket) 聚合的学习时长。

bucket 由前端生成，直接当 hashmap 的 key：
  unit:27:4 / skill:27 / skills / feynman:12 / feynman / quiz / resume:3 / resume / jd

服务端只做 upsert 累加，不解码、不 join、不猜标签 —— label 由客户端写。
"""
from sqlalchemy import Column, Date, DateTime, Integer, String, UniqueConstraint, func

from app.database.connection import Base


class StudyBucket(Base):
    __tablename__ = "study_bucket"
    __table_args__ = (
        UniqueConstraint("user_id", "day", "bucket_key", name="uq_study_bucket_day_key"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, nullable=False, index=True)
    day = Column(Date, nullable=False, index=True)
    bucket_key = Column(String(80), nullable=False)
    label = Column(String(200), nullable=False, default="")
    seconds = Column(Integer, nullable=False, default=0)
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())
