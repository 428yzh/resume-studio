from sqlalchemy import Column, Integer, String, Text, DateTime, func
from app.database.connection import Base


class Job(Base):
    __tablename__ = "jobs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, nullable=True, index=True)
    title = Column(String(200), nullable=False)
    company = Column(String(200), default="")
    city = Column(String(100), default="")
    salary = Column(String(100), default="")
    experience = Column(String(100), default="")
    education = Column(String(100), default="")
    jd = Column(Text, default="")  # 任职要求摘要
    url = Column(String(500), default="", index=True)
    posted_at = Column(String(10), nullable=True)  # 发布日期 YYYY-MM-DD；NULL = 日期未知
    created_at = Column(DateTime, server_default=func.now())
