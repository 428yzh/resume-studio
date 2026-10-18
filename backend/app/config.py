from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str = "sqlite+aiosqlite:///./resume_app.db"
    deepseek_api_key: str = ""
    deepseek_base_url: str = "https://api.deepseek.com/v1"
    # 唯一一处模型名默认值：调用点全部读 settings.deepseek_model（.env 可覆盖）。
    # search.js 子进程的 WEBSEARCH_MODEL 同源 —— 但它走 DeepSeek 专属 websearch 包，
    # 换非 DeepSeek 服务时岗位推荐/资源搜索会降级。
    deepseek_model: str = "deepseek-v4-flash"
    cors_origins: str = "http://localhost:5173,http://localhost:5174"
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
    # 邮件里的链接前缀（前端地址）。上公网改成 https://你的域名
    app_base_url: str = "http://localhost:5173"

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}


settings = Settings()
