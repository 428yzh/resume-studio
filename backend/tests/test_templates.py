"""TC-TEMPLATE 系列：模板管理"""
import json
import pytest
from sqlalchemy import select

from app.models.template import ResumeTemplate


@pytest.mark.asyncio
class TestTemplates:
    async def _seed_template(self, db_session):
        t = ResumeTemplate(
            name="测试模板",
            description="测试描述",
            structure=json.dumps({
                "sections": [
                    {"key": "header", "title": "个人信息", "required": True, "max_length": 500}
                ]
            }),
            is_default=True,
        )
        db_session.add(t)
        await db_session.commit()

    async def test_list_templates(self, client, db_session):
        """TC-TEMPLATE-001: GET /api/templates 列出模板"""
        await self._seed_template(db_session)
        resp = await client.get("/api/templates")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) >= 1
        assert data[0]["name"] == "测试模板"

    async def test_get_template(self, client, db_session):
        """TC-TEMPLATE-002: GET /api/templates/:id 获取模板详情"""
        await self._seed_template(db_session)
        result = await db_session.execute(select(ResumeTemplate))
        t = result.scalar_one()

        resp = await client.get(f"/api/templates/{t.id}")
        assert resp.status_code == 200
        assert resp.json()["name"] == "测试模板"

    async def test_get_template_not_found(self, client):
        """TC-TEMPLATE-002b: 不存在的模板返回 404"""
        resp = await client.get("/api/templates/999")
        assert resp.status_code == 404


# 与 frontend/core/models/section.ts::SECTION_FORM_CONFIGS 的 key 集合同步 —— 改一边就得改另一边
CANONICAL_SECTION_KEYS = {
    "header", "summary", "experience", "education", "skills",
    "projects", "certifications", "languages",
}


def test_seed_section_keys_are_canonical():
    """TC-TEMPLATE-003: 种子模板用的 key 必须是前端认的 ——
    曾用 certificates/portfolio，切到这些模板区块有标题没字段（空卡）。"""
    from app.seed import TEMPLATES
    for t in TEMPLATES:
        for sec in t["structure"]["sections"]:
            assert sec["key"] in CANONICAL_SECTION_KEYS, f"{t['name']} 用了前端不认的 key: {sec['key']}"


@pytest.mark.asyncio
async def test_migrate_old_section_keys(monkeypatch):
    """TC-TEMPLATE-004: 老库的 certificates/portfolio 被改写成 canonical key，且幂等（跑第二遍不动）"""
    from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
    from app.database.connection import Base
    from app.seed import migrate_template_section_keys

    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    Session = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    monkeypatch.setattr("app.seed.async_session", Session)

    async with Session() as session:
        session.add(ResumeTemplate(
            name="老模板", description="", is_default=False,
            structure=json.dumps({"sections": [
                {"key": "certificates", "title": "证书荣誉"},
                {"key": "portfolio", "title": "作品精选"},
                {"key": "header", "title": "个人信息"},
            ]}),
        ))
        await session.commit()

    await migrate_template_section_keys()
    await migrate_template_section_keys()  # 幂等：第二遍不应有变化

    async with Session() as session:
        t = (await session.execute(select(ResumeTemplate))).scalar_one()
        keys = [s["key"] for s in json.loads(t.structure)["sections"]]
        assert keys == ["certifications", "projects", "header"]

    await engine.dispose()
