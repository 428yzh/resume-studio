"""管理后台：站主门禁 + 概览 / CDK / 审计明细。"""
import pytest

pytestmark = pytest.mark.asyncio


async def test_overview_requires_owner(client, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "owner_user_id", 999)
    resp = await client.get("/api/admin/overview")
    assert resp.status_code == 403


async def test_overview_shape(client):
    resp = await client.get("/api/admin/overview")
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert {"audit", "gate", "tasks", "users", "cdk", "truth"} <= set(data)
    assert {"today", "week", "by_feature"} <= set(data["audit"])
    assert {"inflight", "waiting", "circuit_open"} <= set(data["gate"])
    assert data["users"]["total"] >= 1


async def test_cdk_create_and_list(client):
    resp = await client.post("/api/admin/cdk", json={"count": 2, "max_uses": 3, "note": "测试"})
    assert resp.status_code == 201, resp.text
    created = resp.json()
    assert created["created"] == 2 and len(set(created["codes"])) == 2

    listing = (await client.get("/api/admin/cdk")).json()
    assert len(listing) >= 2
    assert {c["max_uses"] for c in listing} >= {3}


async def test_audit_endpoint_returns_list(client):
    resp = await client.get("/api/admin/audit?limit=5")
    assert resp.status_code == 200
    assert isinstance(resp.json(), list)
