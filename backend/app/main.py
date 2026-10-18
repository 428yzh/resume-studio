from contextlib import asynccontextmanager
import logging
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.auth import get_current_user
from app.config import settings
from app.database.connection import init_db
from app.seed import seed_templates, migrate_template_section_keys
from app.api.auth import router as auth_router
from app.api.health import router as health_router
from app.api.resumes import router as resume_router
from app.api.templates import router as template_router
from app.api.jd_analysis import router as jd_router
from app.api.skills import router as skill_router
from app.api.ai import router as ai_router
from app.api.jobs import router as jobs_router
from app.api.quiz import router as quiz_router
from app.api.mock_interview import router as mock_interview_router
from app.api.feynman import router as feynman_router

# app.* 下的 logger.info（如 AI 评审打点 `[评审临时]`）默认没有 handler，INFO 会被静默丢弃。
# 这里给 app logger 挂上 stderr handler，让打点日志打到 uvicorn 终端。
_ai_logger = logging.getLogger("app")
if not _ai_logger.handlers:
    _ai_logger.setLevel(logging.INFO)
    _ai_logger.addHandler(logging.StreamHandler())


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    await seed_templates()  # 空库补齐 3 套模板（幂等）；Docker 全新卷首次启动就靠它
    await migrate_template_section_keys()  # 老库模板的旧 section key（幂等）
    yield


app = FastAPI(title="Resume App API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins.split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.middleware("http")
async def csrf_origin_guard(request: Request, call_next):
    """Cookie 鉴权的 CSRF 兜底：带 Origin 的写请求必须同源或命中白名单。

    无 Origin 的请求（curl / 测试 / 老客户端）放行 —— SameSite=Lax 挡住跨站表单提交。
    """
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        origin = request.headers.get("origin")
        if origin:
            allowed = {
                o.strip().rstrip("/")
                for o in settings.cors_origins.split(",") if o.strip()
            }
            host = request.headers.get("host", "")
            if urlsplit(origin).netloc != host and origin.rstrip("/") not in allowed:
                return JSONResponse({"detail": "跨站请求被拒绝"}, status_code=403)
    return await call_next(request)


app.include_router(health_router)
app.include_router(auth_router)
# 其余业务路由统一要求登录；需要归属对象的 handler 再单独 Depends(get_current_user)
for _router in (
    resume_router, template_router, jd_router, skill_router, ai_router,
    jobs_router, quiz_router, mock_interview_router, feynman_router,
):
    app.include_router(_router, dependencies=[Depends(get_current_user)])


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host="0.0.0.0", port=8001, reload=True)
