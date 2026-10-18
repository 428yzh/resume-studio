"""TC-STORE-USER 系列：AI 结果缓存 / 学习步骤完成 / 漂浮便签的服务端存储与隔离。"""
import json

import pytest
from sqlalchemy import select

from app.models.ai_cache import AiCache
from app.models.skill import Skill, SkillNote

pytestmark = pytest.mark.asyncio

PASSWORD = "correct-horse-battery"


async def _signup(client_factory, email):
    client = client_factory()
    resp = await client.post("/api/auth/register", json={
        "email": email, "password": PASSWORD, "invite_code": "test-invite",
    })
    assert resp.status_code == 201, resp.text
    return client


async def _new_skill(client, name="React"):
    resp = await client.post("/api/skills", json={"name": name, "notes": "前端框架"})
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


# ─── AI 缓存 ─────────────────────────────────────────────────

async def test_ai_cache_roundtrip(client):
    """TC-STORE-001: PUT/GET/DELETE 一套；同 key 覆盖"""
    assert (await client.put(
        "/api/ai/cache", json={"key": "explain__1__1", "value": "讲解正文"}
    )).status_code == 204
    got = await client.get("/api/ai/cache", params={"key": "explain__1__1"})
    assert got.json()["value"] == "讲解正文"

    assert (await client.put(
        "/api/ai/cache", json={"key": "explain__1__1", "value": "新正文"}
    )).status_code == 204
    got = await client.get("/api/ai/cache", params={"key": "explain__1__1"})
    assert got.json()["value"] == "新正文"

    assert (await client.delete("/api/ai/cache", params={"key": "explain__1__1"})).status_code == 204
    got = await client.get("/api/ai/cache", params={"key": "explain__1__1"})
    assert got.json()["value"] is None


async def test_ai_cache_is_per_user(client_factory, db_session):
    """TC-STORE-002: 同一个 key 两个用户互不可见"""
    a = await _signup(client_factory, "a@example.com")
    b = await _signup(client_factory, "b@example.com")

    await a.put("/api/ai/cache", json={"key": "shared-key", "value": "A 的内容"})
    assert (await b.get("/api/ai/cache", params={"key": "shared-key"})).json()["value"] is None

    await b.put("/api/ai/cache", json={"key": "shared-key", "value": "B 的内容"})
    assert (await a.get("/api/ai/cache", params={"key": "shared-key"})).json()["value"] == "A 的内容"
    assert (await b.get("/api/ai/cache", params={"key": "shared-key"})).json()["value"] == "B 的内容"

    # 删自己的不影响对方
    await a.delete("/api/ai/cache", params={"key": "shared-key"})
    assert (await b.get("/api/ai/cache", params={"key": "shared-key"})).json()["value"] == "B 的内容"

    rows = (await db_session.execute(select(AiCache))).scalars().all()
    assert len(rows) == 1


async def test_ai_cache_size_limit(client):
    """TC-STORE-003: 单条 200KB 上限 413；key 超长 422"""
    big = "x" * 200_001
    resp = await client.put("/api/ai/cache", json={"key": "big", "value": big})
    assert resp.status_code == 413

    too_long = await client.put("/api/ai/cache", json={"key": "k" * 256, "value": "v"})
    assert too_long.status_code == 422


# ─── 学习步骤完成勾选 ─────────────────────────────────────────

async def test_progress_toggle(client, db_session):
    """TC-STORE-004: 勾选/取消按 unit_key 增删，返回完整列表"""
    skill_id = await _new_skill(client)

    empty = await client.get(f"/api/skills/{skill_id}/progress")
    assert empty.json()["completed_units"] == []

    on = await client.put(
        f"/api/skills/{skill_id}/progress", json={"unit_key": "1,2", "completed": True}
    )
    assert on.json()["completed_units"] == ["1,2"]

    # 幂等：重复勾选不重复
    again = await client.put(
        f"/api/skills/{skill_id}/progress", json={"unit_key": "1,2", "completed": True}
    )
    assert again.json()["completed_units"] == ["1,2"]

    await client.put(
        f"/api/skills/{skill_id}/progress", json={"unit_key": "3", "completed": True}
    )
    off = await client.put(
        f"/api/skills/{skill_id}/progress", json={"unit_key": "1,2", "completed": False}
    )
    assert off.json()["completed_units"] == ["3"]

    # 落库是 JSON 数组
    skill = (await db_session.execute(select(Skill).where(Skill.id == skill_id))).scalar_one()
    assert json.loads(skill.completed_units) == ["3"]


async def test_progress_cross_user_404(client_factory):
    """TC-STORE-005: 别人的技能进度读写一律 404"""
    a = await _signup(client_factory, "a@example.com")
    b = await _signup(client_factory, "b@example.com")
    skill_id = await _new_skill(a)

    assert (await b.get(f"/api/skills/{skill_id}/progress")).status_code == 404
    assert (await b.put(
        f"/api/skills/{skill_id}/progress", json={"unit_key": "1", "completed": True}
    )).status_code == 404
    assert (await a.get(f"/api/skills/{skill_id}/progress")).json()["completed_units"] == []


async def test_progress_survives_bad_stored_value(client, db_session):
    """TC-STORE-006: 列里是坏 JSON 时按空列表降级，不 500"""
    skill_id = await _new_skill(client)
    skill = (await db_session.execute(select(Skill).where(Skill.id == skill_id))).scalar_one()
    skill.completed_units = "not-json"
    await db_session.commit()

    resp = await client.get(f"/api/skills/{skill_id}/progress")
    assert resp.status_code == 200
    assert resp.json()["completed_units"] == []


# ─── 漂浮便签 ─────────────────────────────────────────────────

async def test_sticky_and_cornell_preserve_each_other(client):
    """TC-STORE-007: 只传 sticky 不清 Cornell，只传 Cornell 不清便签"""
    skill_id = await _new_skill(client)

    await client.put(f"/api/skills/{skill_id}/notes", json={
        "unit_key": "1", "cornell": json.dumps({"cues": "线索", "notes": "笔记", "summary": "总结"}),
    })
    await client.put(f"/api/skills/{skill_id}/notes", json={
        "unit_key": "1", "sticky": "随手记",
    })
    notes = await client.get(f"/api/skills/{skill_id}/notes")
    row = notes.json()[0]
    assert row["sticky"] == "随手记"
    assert json.loads(row["cornell"])["notes"] == "笔记"

    await client.put(f"/api/skills/{skill_id}/notes", json={
        "unit_key": "1", "cornell": json.dumps({"cues": "", "notes": "改过", "summary": ""}),
    })
    notes = await client.get(f"/api/skills/{skill_id}/notes")
    row = notes.json()[0]
    assert row["sticky"] == "随手记"
    assert json.loads(row["cornell"])["notes"] == "改过"


async def test_sticky_only_creates_note(client, db_session):
    """TC-STORE-008: 只存便签也能建行，Cornell 为空串而不是 NULL"""
    skill_id = await _new_skill(client)
    resp = await client.put(f"/api/skills/{skill_id}/notes", json={
        "unit_key": "2", "sticky": "只有便签",
    })
    assert resp.status_code == 200
    assert resp.json()["sticky"] == "只有便签"
    assert resp.json()["cornell"] == ""

    note = (await db_session.execute(select(SkillNote))).scalars().one()
    assert note.cornell == ""


async def test_notes_cross_user_404(client_factory):
    """TC-STORE-009: 别人的技能笔记读写 404"""
    a = await _signup(client_factory, "a@example.com")
    b = await _signup(client_factory, "b@example.com")
    skill_id = await _new_skill(a)

    assert (await b.get(f"/api/skills/{skill_id}/notes")).status_code == 404
    assert (await b.put(
        f"/api/skills/{skill_id}/notes", json={"unit_key": "1", "sticky": "偷看"}
    )).status_code == 404
