from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class JobResponse(BaseModel):
    id: int
    title: str
    company: str
    city: str
    salary: str
    experience: str
    education: str
    jd: str
    url: str
    posted_at: str | None = None  # NULL = 发布日期未知（模型没看到日期），不代表过期
    created_at: datetime

    model_config = {"from_attributes": True}


class JobRefreshResponse(BaseModel):
    """刷新信封：HTTP 恒 200，失败语义在 status（ok / empty / error）"""

    status: Literal["ok", "empty", "error"]
    message: str
    jobs: list[JobResponse]
