"""AI 闸门：重试、熔断、并发上限。不调真实模型。"""
import asyncio

import httpx
import pytest
from openai import APIConnectionError

from app.config import settings
from app.services import ai_gate


def _conn_error():
    return APIConnectionError(request=httpx.Request("POST", "https://fake.ai/v1"))


@pytest.fixture(autouse=True)
def _reset_gate(monkeypatch):
    saved = (
        settings.ai_max_retries, settings.ai_circuit_failures,
        settings.ai_circuit_seconds, settings.ai_max_concurrency,
        settings.ai_user_max_concurrency,
    )
    monkeypatch.setattr(ai_gate, "_backoff", lambda attempt: 0)
    ai_gate.gate.open_until = 0.0
    ai_gate.gate.failures = 0
    yield
    (
        settings.ai_max_retries, settings.ai_circuit_failures,
        settings.ai_circuit_seconds, settings.ai_max_concurrency,
        settings.ai_user_max_concurrency,
    ) = saved
    ai_gate.gate.open_until = 0.0
    ai_gate.gate.failures = 0


@pytest.mark.asyncio
async def test_run_retries_then_succeeds():
    settings.ai_max_retries = 2
    calls = {"n": 0}

    async def flaky(**kwargs):
        calls["n"] += 1
        if calls["n"] < 3:
            raise _conn_error()
        return "ok"

    assert await ai_gate.run(flaky) == "ok"
    assert calls["n"] == 3


@pytest.mark.asyncio
async def test_run_gives_up_after_retries():
    settings.ai_max_retries = 1
    settings.ai_circuit_failures = 99
    calls = {"n": 0}

    async def boom(**kwargs):
        calls["n"] += 1
        raise _conn_error()

    with pytest.raises(APIConnectionError):
        await ai_gate.run(boom)
    assert calls["n"] == 2


@pytest.mark.asyncio
async def test_circuit_opens_and_short_circuits():
    settings.ai_max_retries = 0
    settings.ai_circuit_failures = 2
    settings.ai_circuit_seconds = 30
    calls = {"n": 0}

    async def boom(**kwargs):
        calls["n"] += 1
        raise _conn_error()

    for _ in range(2):
        with pytest.raises(APIConnectionError):
            await ai_gate.run(boom)
    assert ai_gate.stats()["circuit_open"] is True

    async def should_not_run(**kwargs):
        calls["n"] += 1
        return "ok"

    with pytest.raises(APIConnectionError):
        await ai_gate.run(should_not_run)
    assert calls["n"] == 2  # 熔断后没有再调用上游

    ai_gate.gate.open_until = 0.0  # 冷却结束
    assert await ai_gate.run(should_not_run) == "ok"


@pytest.mark.asyncio
async def test_user_slot_limits_parallel_calls():
    settings.ai_max_concurrency = 4
    settings.ai_user_max_concurrency = 1
    ai_gate.current_user_id.set(7)
    running = 0
    peak = 0

    async def work(**kwargs):
        nonlocal running, peak
        running += 1
        peak = max(peak, running)
        await asyncio.sleep(0.02)
        running -= 1
        return "ok"

    try:
        await asyncio.gather(*(ai_gate.run(work) for _ in range(3)))
    finally:
        ai_gate.current_user_id.set(None)
    assert peak == 1


def test_stats_shape():
    stats = ai_gate.stats()
    assert {"inflight", "waiting", "total_calls", "circuit_open",
            "max_concurrency", "user_max_concurrency"} <= set(stats)
