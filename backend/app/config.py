from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    # 生产 / 本地开发都走 PostgreSQL。测试例外：conftest 自建内存 SQLite，不读这个值。
    # docker-compose 里连 postgres 容器；本地 uvicorn 连 localhost 上映射出来的 5432。
    database_url: str = "postgresql+asyncpg://resumeapp:resumeapp@localhost:5432/resume_app"
    deepseek_api_key: str = ""
    deepseek_base_url: str = "https://opencode.ai/inference/go/openai/v1"
    # 唯一一处模型名默认值：调用点全部读 settings.deepseek_model（.env 可覆盖）。
    # search.js 子进程的 WEBSEARCH_MODEL 同源 —— 但它走 DeepSeek 专属 websearch 包，
    # 换非 DeepSeek 服务时岗位推荐/资源搜索会降级。
    deepseek_model: str = "deepseek-v4.1-flash"
    # 联网搜索（岗位推荐 / 学习资源）走 DeepSeek 专属 /anthropic + web_search 工具，
    # key / 端点 / 模型与主 AI 端点分开：主端点可以换 OpenCode 等不支持搜索的服务。
    deepseek_search_api_key: str = ""
    deepseek_search_base_url: str = "https://api.deepseek.com"
    deepseek_search_model: str = "deepseek-v4-flash"
    cors_origins: str = "http://localhost:5173,http://localhost:5174,http://127.0.0.1:5173,http://127.0.0.1:5174"
    max_upload_size_mb: int = 10
    # 邀请码注册：逗号分隔；空 = 注册关闭。公网部署时设好并私下发给用户
    invite_codes: str = ""
    # HTTPS 部署时打开（本地 http 必须 false，否则浏览器不种 Cookie）
    session_cookie_secure: bool = False
    # BOSS 扩展共享密钥；空 = 扩展的两个端点不可用（扩展发不了 HttpOnly Cookie）
    extension_token: str = ""
    # SMTP：空 = 邮件功能关闭（注册/登录照常，只是不发验证信 / 无法找回密码）
    smtp_host: str = ""
    smtp_port: int = 465
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""  # 一般与 smtp_user 相同
    smtp_tls: str = "ssl"  # ssl（465）/ starttls（587）/ none
    # 开发用：不连 SMTP，把验证 / 重置链接打到后端日志里（生产必须 false）
    mail_dev_log: bool = False
    # 邮件里的链接前缀（前端地址）。上公网改成 https://你的域名
    app_base_url: str = "http://localhost:5173"
    # 加技能时被动同步面试题（后台 AI 生成）；测试里关掉，避免真打面试鸭
    truth_sync_enabled: bool = True
    # 同步并发：多个技能同时补题时最多几个在跑；0 或负数按 1 处理
    truth_sync_concurrency: int = 3
    # 站主账号（不受体验版额度限制）；默认第一个注册用户
    owner_user_id: int = 1
    # 全局 AI 开关：false = 所有 AI 功能降级（生产出事时一键止损，不用改代码）
    ai_enabled: bool = True
    # AI 闸门：单进程内全局并发 / 单用户并发 / 重试 / 连续失败熔断
    ai_max_concurrency: int = 8
    ai_user_max_concurrency: int = 2
    ai_max_retries: int = 2
    ai_circuit_failures: int = 5
    ai_circuit_seconds: int = 30
    # 后台补题任务排队上限（超过直接不跑，避免无限 create_task）
    truth_task_max_pending: int = 20
    # 审计日志保留天数（按文件修改时间清理轮转文件）
    audit_retention_days: int = 30
    # 提示词版本：改提示词时手动 bump，审计日志用它定位「哪版提示词出的问题」
    prompt_version: str = "2026-11-08"

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}


settings = Settings()
