"""上线前检查 .env：只打印「配了没 / 是否安全」，绝不打印密钥本身。

用法（backend/ 下）：
    PYTHONPATH=. venv/Scripts/python.exe scripts/check_env.py
"""
import sys

from app.config import settings


def masked(value: str) -> str:
    if not value:
        return "未配置"
    if len(value) <= 8:
        return "已配置（过短）"
    return f"已配置（{value[:3]}…{value[-2:]}，{len(value)} 位）"


def main() -> None:
    https = settings.app_base_url.lower().startswith("https://")
    checks = [
        ("DEEPSEEK_API_KEY", masked(settings.deepseek_api_key), bool(settings.deepseek_api_key)),
        ("DEEPSEEK_SEARCH_API_KEY", masked(settings.deepseek_search_api_key), bool(settings.deepseek_search_api_key)),
        ("INVITE_CODES（空 = 注册关闭）", "已配置" if settings.invite_codes.strip() else "未配置", bool(settings.invite_codes.strip())),
        ("SMTP_HOST（空 = 不能找回密码）", masked(settings.smtp_host), bool(settings.smtp_host)),
        ("SESSION_COOKIE_SECURE", str(settings.session_cookie_secure), settings.session_cookie_secure == https),
        ("CORS_ORIGINS", settings.cors_origins, "localhost" not in settings.cors_origins),
        ("OWNER_USER_ID", str(settings.owner_user_id), True),
        ("TRUTH_SYNC_CONCURRENCY", str(settings.truth_sync_concurrency), settings.truth_sync_concurrency >= 1),
    ]
    bad = 0
    for name, shown, ok in checks:
        flag = "OK " if ok else "!! "
        bad += 0 if ok else 1
        print(f"[{flag}] {name}: {shown}")

    if https and not settings.session_cookie_secure:
        print("!!  APP_BASE_URL 是 https，但 SESSION_COOKIE_SECURE=false —— 登录 Cookie 不会带 Secure")
    if not settings.invite_codes.strip():
        print("!!  INVITE_CODES 为空，任何人都注册不了")
    if not settings.smtp_host:
        print("!!  没配 SMTP：邮箱验证 / 找回密码不可用（注册登录仍可用）")
    if not settings.deepseek_search_api_key:
        print("!!  没配搜索 key：岗位推荐会返回 error 信封")

    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
