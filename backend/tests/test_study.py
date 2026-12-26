"""TC-STUDY：学习时长 bucket 表（同一 (用户, 日, 板块) 累加）"""
from datetime import date, timedelta

import pytest

from app.models.study import StudyBucket


def _day(delta: int = 0) -> str:
    return (date.today() + timedelta(days=delta)).isoformat()


async def _time(client, **over):
    body = {"day": _day(), "bucket_key": "unit:7:1", "label": "单元 A", "seconds": 30}
    body.update(over)
    return await client.post("/api/study/time", json=body)


@pytest.mark.asyncio
async def test_time_upserts_same_bucket_and_caps(client):
    assert (await _time(client)).status_code == 204
    assert (await _time(client, seconds=9999, label="单元 A（改名）")).status_code == 204
    # 0 / 负数不入库
    assert (await _time(client, seconds=0)).status_code == 204
    assert (await _time(client, seconds=-20)).status_code == 204

    body = (await client.get(f"/api/study/day?date={_day()}")).json()
    assert body["seconds"] == 30 + 120
    assert body["buckets"] == [{"key": "unit:7:1", "label": "单元 A（改名）", "seconds": 150}]


@pytest.mark.asyncio
async def test_time_rejects_bad_bucket_and_day(client):
    assert (await _time(client, bucket_key="whatever")).status_code == 422
    assert (await _time(client, day="2020-01-01")).status_code == 422


@pytest.mark.asyncio
async def test_calendar_sums_by_day(client):
    await _time(client)
    await _time(client, bucket_key="quiz", label="面试题库", seconds=45)
    await _time(client, bucket_key="feynman:3", label="RAG 房间", seconds=20)

    days = (await client.get("/api/study/calendar")).json()["days"]
    assert days[-1]["day"] == _day()
    assert days[-1]["seconds"] == 95


@pytest.mark.asyncio
async def test_day_buckets_sorted_and_isolated(client, db_session):
    await _time(client, bucket_key="quiz", label="面试题库", seconds=10)
    await _time(client, bucket_key="unit:7:1", label="单元 A", seconds=30)
    await _time(client, bucket_key="resume:3", label="我的简历", seconds=20)
    db_session.add(StudyBucket(
        user_id=99, day=date.today(), bucket_key="unit:7:1", label="别人的", seconds=999,
    ))
    await db_session.commit()

    body = (await client.get(f"/api/study/day?date={_day()}")).json()
    assert [b["key"] for b in body["buckets"]] == ["unit:7:1", "quiz", "resume:3"]
    assert body["seconds"] == 60
    assert body["buckets"][0]["label"] == "单元 A"


@pytest.mark.asyncio
async def test_day_rejects_bad_date(client):
    assert (await client.get("/api/study/day?date=2024/01/01")).status_code == 422
