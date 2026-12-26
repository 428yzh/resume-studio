"""AI 调用闸门：全局并发 + 每用户并发 + 有限重试 + 连续失败熔断。

所有 AI 调用都经过 `ai_service._patch_audit` 的同一个包装，所以只在这里拦一次，
新增调用点自动受控。单进程 uvicorn 下够用；多实例部署时把这里换成 Redis 限流。
"""
from __future__ import annotations

import asyncio
import random
import time
from contextlib import asynccontextmanager
from contextvars import ContextVar
from typing import Optional

import httpx
from openai import APIConnectionError, APIStatusError, APITimeoutError, RateLimitError

from app.config import settings

# 请求级用户 id：由 auth.get_current_user 写入。后台任务由 create_task 继承。
current_user_id: ContextVar[Optional[int]] = ContextVar("ai_current_user", default=None)


class _Gate:
    def __init__(self) -> None:
        self.global_sem = asyncio.Semaphore(max(1, settings.ai_max_concurrency))
        self.user_sems: dict[int, asyncio.Semaphore] = {}
        self.user_inflight: dict[int, int] = {}
        self.inflight = 0
        self.waiting = 0
        self.total = 0
        self.rate_limited = 0
        self.failures = 0
        self.open_until = 0.0
        self.last_error = ""

    def _user_sem(self, user_id: int) -> asyncio.Semaphore:
        sem = self.user_sems.get(user_id)
        if sem is None:
            sem = asyncio.Semaphore(max(1, settings.ai_user_max_concurrency))
            self.user_sems[user_id] = sem
        return sem

    def circuit_open(self) -> bool:
        return bool(self.open_until) and time.monotonic() < self.open_until

    def check_circuit(self) -> None:
        if self.circuit_open():
            raise APIConnectionError(
                message="AI 服务连续失败，已暂停一段时间，请稍后再试。",
                request=httpx.Request("POST", "https://circuit.open/ai"),
            )
        if self.open_until and time.monotonic() >= self.open_until:
            self.open_until = 0.0

    @asynccontextmanager
    async def slot(self, count: bool = True):
        user_id = current_user_id.get()
        self.waiting += 1
        got_user = got_global = False
        try:
            if user_id is not None:
                await self._user_sem(user_id).acquire()
                got_user = True
                self.user_inflight[user_id] = self.user_inflight.get(user_id, 0) + 1
            await self.global_sem.acquire()
            got_global = True
            self.waiting -= 1
            self.inflight += 1
            if count:
                self.total += 1
            yield
        finally:
            if got_global:
                self.inflight -= 1
                self.global_sem.release()
            else:
                self.waiting -= 1
            if got_user:
                self.user_inflight[user_id] = max(0, self.user_inflight.get(user_id, 1) - 1)
                self._user_sem(user_id).release()

    def success(self) -> None:
        self.failures = 0

    def failure(self, exc: Exception) -> None:
        if isinstance(exc, RateLimitError):
            self.rate_limited += 1
        self.failures += 1
        self.last_error = f"{type(exc).__name__}: {str(exc)[:200]}"
        if self.failures >= max(1, settings.ai_circuit_failures):
            self.open_until = time.monotonic() + max(1, settings.ai_circuit_seconds)
            self.failures = 0


gate = _Gate()

_RETRYABLE = (RateLimitError, APIConnectionError, APITimeoutError)


def _backoff(attempt: int) -> float:
    return min(8.0, 0.5 * (2 ** attempt)) + random.uniform(0, 0.3)


async def run(fn, **kwargs):
    """带闸门与重试地调用一次 AI（非流式，或流的建立）。"""
    gate.check_circuit()
    retries = max(0, settings.ai_max_retries)
    for attempt in range(retries + 1):
        async with gate.slot():
            try:
                result = await fn(**kwargs)
                gate.success()
                return result
            except _RETRYABLE as exc:
                gate.failure(exc)
                if attempt >= retries:
                    raise
            except APIStatusError as exc:
                gate.failure(exc)
                if exc.status_code < 500 or attempt >= retries:
                    raise
        await asyncio.sleep(_backoff(attempt))


def stats() -> dict:
    now = time.monotonic()
    return {
        "inflight": gate.inflight,
        "waiting": gate.waiting,
        "total_calls": gate.total,
        "rate_limited": gate.rate_limited,
        "consecutive_failures": gate.failures,
        "circuit_open": gate.circuit_open(),
        "circuit_open_for_s": round(max(0.0, gate.open_until - now), 1),
        "last_error": gate.last_error,
        "max_concurrency": max(1, settings.ai_max_concurrency),
        "user_max_concurrency": max(1, settings.ai_user_max_concurrency),
        "users_inflight": sum(1 for v in gate.user_inflight.values() if v > 0),
    }
