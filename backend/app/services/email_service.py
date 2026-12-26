"""SMTP 发信：邮箱验证 + 找回密码。

只依赖标准库 smtplib。SMTP_HOST 为空时整套关闭（本地/测试不需要配邮件）。
发信放在线程里跑，不阻塞事件循环。
"""
import asyncio
import logging
import smtplib
import ssl
from email.message import EmailMessage

from app.config import settings

logger = logging.getLogger(__name__)


def email_configured() -> bool:
    return settings.mail_dev_log or bool(
        settings.smtp_host and (settings.smtp_from or settings.smtp_user)
    )


def _mask(email: str) -> str:
    local, _, domain = (email or "").partition("@")
    return f"{local[:1]}***@{domain}" if domain else "***"


def _send_sync(to: str, subject: str, body: str) -> None:
    sender = settings.smtp_from or settings.smtp_user
    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)

    timeout = 10
    mode = (settings.smtp_tls or "ssl").lower()
    if mode == "ssl":
        context = ssl.create_default_context()
        with smtplib.SMTP_SSL(
            settings.smtp_host, settings.smtp_port, timeout=timeout, context=context
        ) as smtp:
            if settings.smtp_user:
                smtp.login(settings.smtp_user, settings.smtp_password)
            smtp.send_message(msg)
    else:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=timeout) as smtp:
            if mode == "starttls":
                smtp.starttls(context=ssl.create_default_context())
            if settings.smtp_user:
                smtp.login(settings.smtp_user, settings.smtp_password)
            smtp.send_message(msg)


async def send_email(to: str, subject: str, body: str) -> bool:
    """发送失败只记日志、返回 False —— 调用方据此决定是否提示，但不阻断主流程。"""
    if not email_configured():
        return False
    if settings.mail_dev_log:
        logger.info("[MAIL_DEV_LOG] to=%s subject=%s\n%s", _mask(to), subject, body)
        return True
    try:
        await asyncio.to_thread(_send_sync, to, subject, body)
        return True
    except Exception:
        # 不打印正文 / token（链接本身就能改密）
        logger.warning("SMTP 发送失败 recipient=%s", _mask(to), exc_info=True)
        return False


def _link(path: str, token: str) -> str:
    return f"{settings.app_base_url.rstrip('/')}{path}?token={token}"


async def send_verification_email(to: str, token: str) -> bool:
    return await send_email(
        to,
        "验证你的职树邮箱",
        "你好：\n\n"
        f"请打开下面的链接验证邮箱（24 小时内有效）：\n{_link('/verify-email', token)}\n\n"
        "如果这不是你本人的操作，忽略这封邮件即可。\n",
    )


async def send_password_reset_email(to: str, token: str) -> bool:
    return await send_email(
        to,
        "重置你的职树密码",
        "你好：\n\n"
        f"请打开下面的链接设置新密码（1 小时内有效，只能用一次）：\n{_link('/reset-password', token)}\n\n"
        "如果这不是你本人的操作，忽略这封邮件即可，你的密码不会被修改。\n",
    )
