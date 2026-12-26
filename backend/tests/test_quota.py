"""体验版额度 + CDK 兑换（TC-QUOTA）。"""
import pytest

from app.models.user import CdkCode


async def _register(client, email: str) -> dict:
    resp = await client.post("/api/auth/register", json={
        "email": email, "password": "password123", "invite_code": "test-invite",
    })
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_trial_limits_and_cdk_unlock(client_factory, db_session):
    owner = client_factory()
    assert (await _register(owner, "owner@example.com"))["plan"] == "vip"

    trial = client_factory()
    assert (await _register(trial, "trial@example.com"))["plan"] == "trial"

    # 体验版 2 份简历
    for i in range(2):
        resp = await trial.post("/api/resumes", json={"title": f"r{i}"})
        assert resp.status_code == 201, resp.text
    blocked = await trial.post("/api/resumes", json={"title": "r3"})
    assert blocked.status_code == 403
    assert "额度已用完" in blocked.json()["detail"]

    # 兑换码解锁：大小写不敏感，兑换后可以继续建
    db_session.add(CdkCode(code="TEST-VIP-0001", max_uses=1))
    await db_session.commit()
    redeemed = await trial.post("/api/auth/redeem", json={"code": "test-vip-0001"})
    assert redeemed.status_code == 200
    assert redeemed.json()["plan"] == "vip"
    assert (await trial.post("/api/resumes", json={"title": "r3"})).status_code == 201

    again = await trial.post("/api/auth/redeem", json={"code": "TEST-VIP-0001"})
    assert again.status_code == 400


@pytest.mark.asyncio
async def test_redeem_rejects_unknown_and_exhausted_code(client_factory, db_session):
    owner = client_factory()
    await _register(owner, "owner@example.com")
    trial = client_factory()
    await _register(trial, "trial@example.com")

    assert (await trial.post("/api/auth/redeem", json={"code": "NOPE"})).status_code == 400

    db_session.add(CdkCode(code="USED-UP", max_uses=1, used_count=1))
    await db_session.commit()
    assert (await trial.post("/api/auth/redeem", json={"code": "USED-UP"})).status_code == 400


@pytest.mark.asyncio
async def test_quota_summary_counts_business_rows(client_factory):
    owner = client_factory()
    await _register(owner, "owner@example.com")
    trial = client_factory()
    await _register(trial, "trial@example.com")
    await trial.post("/api/resumes", json={"title": "r1"})

    data = (await trial.get("/api/auth/quota")).json()
    assert data["plan"] == "trial"
    assert data["limits"]["resume"] == 2
    assert data["used"]["resume"] == 1

    owner_data = (await owner.get("/api/auth/quota")).json()
    assert owner_data["unlimited"] is True
