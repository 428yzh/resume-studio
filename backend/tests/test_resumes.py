"""TC-RESUME 系列：简历 CRUD + 岗位版本 + 导入日期归一"""
import pytest

from app.models.jd_analysis import JDAnalysis
from app.services.ai_service import normalize_date, _normalize_resume_dates


@pytest.mark.asyncio
class TestResumes:
    async def test_create_resume(self, client):
        """TC-RESUME-001: POST /api/resumes 创建简历"""
        resp = await client.post("/api/resumes", json={
            "title": "测试简历",
            "template_id": 1,
            "sections": {"summary": "资深前端开发"},
        })
        assert resp.status_code == 201
        data = resp.json()
        assert data["title"] == "测试简历"
        assert data["sections"]["summary"] == "资深前端开发"

    async def test_list_resumes(self, client):
        """TC-RESUME-002: GET /api/resumes 列出简历"""
        await client.post("/api/resumes", json={"title": "简历1"})
        await client.post("/api/resumes", json={"title": "简历2"})

        resp = await client.get("/api/resumes")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) == 2

    async def test_get_resume(self, client):
        """TC-RESUME-003: GET /api/resumes/:id 获取详情"""
        created = await client.post("/api/resumes", json={"title": "测试简历"})
        resume_id = created.json()["id"]

        resp = await client.get(f"/api/resumes/{resume_id}")
        assert resp.status_code == 200
        assert resp.json()["title"] == "测试简历"

    async def test_get_resume_not_found(self, client):
        """TC-RESUME-003b: 不存在的简历返回 404"""
        resp = await client.get("/api/resumes/999")
        assert resp.status_code == 404

    async def test_update_resume(self, client):
        """TC-RESUME-004: PUT /api/resumes/:id 更新简历"""
        created = await client.post("/api/resumes", json={"title": "旧标题"})
        resume_id = created.json()["id"]

        resp = await client.put(f"/api/resumes/{resume_id}", json={"title": "新标题"})
        assert resp.status_code == 200
        assert resp.json()["title"] == "新标题"

    async def test_delete_resume(self, client):
        """TC-RESUME-005: DELETE /api/resumes/:id 删除简历"""
        created = await client.post("/api/resumes", json={"title": "待删除"})
        resume_id = created.json()["id"]

        resp = await client.delete(f"/api/resumes/{resume_id}")
        assert resp.status_code == 204

        resp = await client.get(f"/api/resumes/{resume_id}")
        assert resp.status_code == 404


@pytest.mark.asyncio
class TestResumeVariants:
    async def test_create_variant_from_base(self, client):
        """TC-VARIANT-001: 岗位版本复制基础内容；列表默认只见基础版本"""
        base = (await client.post("/api/resumes", json={
            "title": "基础简历",
            "sections": {"summary": {"content": "5 年前端"}},
            "target_position": "前端工程师",
        })).json()

        resp = await client.post(f"/api/resumes/{base['id']}/variants", json={
            "target_position": "后端工程师", "target_company": "字节跳动",
        })
        assert resp.status_code == 201
        variant = resp.json()
        assert variant["parent_resume_id"] == base["id"]
        assert variant["target_position"] == "后端工程师"
        assert variant["target_company"] == "字节跳动"
        # 版本名用公司名，不用岗位名
        assert variant["title"] == "基础简历 - 字节跳动"
        assert variant["sections"]["summary"]["content"] == "5 年前端"

        bases = (await client.get("/api/resumes")).json()
        assert [r["id"] for r in bases] == [base["id"]]
        assert bases[0]["variant_count"] == 1

        variants = (await client.get(f"/api/resumes?parent_id={base['id']}")).json()
        assert [r["id"] for r in variants] == [variant["id"]]

    async def test_variant_from_jd_fills_target(self, client, db_session):
        """TC-VARIANT-002: 选了 JD 就带出公司/职位"""
        jd = JDAnalysis(user_id=1, company="美团", position="后端工程师", jd_text="Java")
        db_session.add(jd)
        await db_session.commit()
        await db_session.refresh(jd)
        base = (await client.post("/api/resumes", json={"title": "基础"})).json()

        resp = await client.post(f"/api/resumes/{base['id']}/variants", json={
            "jd_analysis_id": jd.id,
        })
        assert resp.status_code == 201
        assert resp.json()["target_company"] == "美团"
        assert resp.json()["target_position"] == "后端工程师"
        assert resp.json()["jd_analysis_id"] == jd.id

    async def test_variant_requires_position(self, client):
        """TC-VARIANT-003: 没有 JD 也没填岗位 → 422"""
        base = (await client.post("/api/resumes", json={"title": "基础"})).json()
        resp = await client.post(f"/api/resumes/{base['id']}/variants", json={})
        assert resp.status_code == 422

    async def test_variant_of_variant_rejected(self, client):
        """TC-VARIANT-004: 只能从基础版本建岗位版本"""
        base = (await client.post("/api/resumes", json={"title": "基础"})).json()
        variant = (await client.post(f"/api/resumes/{base['id']}/variants", json={
            "target_position": "前端",
        })).json()
        resp = await client.post(f"/api/resumes/{variant['id']}/variants", json={
            "target_position": "后端",
        })
        assert resp.status_code == 400

    async def test_delete_base_cascades_variants(self, client):
        """TC-VARIANT-005: 删基础版本连带删岗位版本；单独删岗位版本不碰基础"""
        base = (await client.post("/api/resumes", json={"title": "基础"})).json()
        v1 = (await client.post(f"/api/resumes/{base['id']}/variants", json={
            "target_position": "前端",
        })).json()
        v2 = (await client.post(f"/api/resumes/{base['id']}/variants", json={
            "target_position": "后端",
        })).json()

        assert (await client.delete(f"/api/resumes/{v1['id']}")).status_code == 204
        assert (await client.get(f"/api/resumes/{v1['id']}")).status_code == 404
        assert (await client.get(f"/api/resumes/{base['id']}")).status_code == 200

        assert (await client.delete(f"/api/resumes/{base['id']}")).status_code == 204
        assert (await client.get(f"/api/resumes/{v2['id']}")).status_code == 404

    async def test_delete_jd_keeps_variant(self, client, db_session):
        """TC-VARIANT-006: 删 JD 只断开关联，岗位版本保留"""
        jd = JDAnalysis(user_id=1, company="美团", position="后端", jd_text="Java")
        db_session.add(jd)
        await db_session.commit()
        await db_session.refresh(jd)
        base = (await client.post("/api/resumes", json={"title": "基础"})).json()
        variant = (await client.post(f"/api/resumes/{base['id']}/variants", json={
            "jd_analysis_id": jd.id,
        })).json()

        assert (await client.delete(f"/api/jd/analyses/{jd.id}")).status_code == 200
        got = (await client.get(f"/api/resumes/{variant['id']}")).json()
        assert got["jd_analysis_id"] is None
        assert got["target_position"] == "后端"


def test_ensure_resume_variant_columns_idempotent():
    """TC-VARIANT-007: 老库补岗位版本列 + 索引，重复执行不报错"""
    from sqlalchemy import create_engine
    from app.database.connection import _ensure_new_columns

    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        for table in ("users", "skills", "skill_notes", "resumes"):
            conn.exec_driver_sql(f"CREATE TABLE {table} (id INTEGER PRIMARY KEY)")
        _ensure_new_columns(conn)
        _ensure_new_columns(conn)

        cols = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(resumes)")}
        assert {"parent_resume_id", "jd_analysis_id"} <= cols
        indexes = {row[1] for row in conn.exec_driver_sql("PRAGMA index_list(resumes)")}
        assert {"ix_resumes_parent_resume_id", "ix_resumes_jd_analysis_id"} <= indexes


@pytest.mark.parametrize("raw,expected", [
    ("2020-06-15", "2020-06-15"),   # 已是标准格式：不动
    ("2020年6月15日", "2020-06-15"),
    ("2020年6月", "2020-06-01"),    # 只有年月补 01
    ("2020年", "2020-01-01"),
    ("2020.6", "2020-06-01"),
    ("2020/6/15", "2020-06-15"),
    ("2020-6", "2020-06-01"),
    ("2020", "2020-01-01"),
    ("2019-2020", "2019-2020"),     # 年份区间：不能编成 2019-20-20，原样留
    ("大三", "大三"),               # 解析不了就原样留，不丢原文
    ("", ""),
    (2021, "2021-01-01"),           # AI 偶尔给数字
])
def test_normalize_date(raw, expected):
    """TC-RESUME-007: 日期归一 —— <input type="date"> 只认 YYYY-MM-DD，别的写法渲染成空白"""
    assert normalize_date(raw) == expected


def test_normalize_resume_dates_sections():
    """TC-RESUME-008: 归一作用到 experience/education/certifications；「至今」清空并勾在职"""
    sections = {
        "experience": [
            {"start_date": "2018年3月", "end_date": "至今", "current": False},
            {"start_date": "2015-07", "end_date": "2017年12月", "current": False},
        ],
        "education": [{"start_date": "2011年9月", "end_date": "2015年6月"}],
        "certifications": [{"name": "PMP", "date": "2021年5月"}],
    }
    _normalize_resume_dates({"sections": sections})

    exp = sections["experience"]
    assert (exp[0]["start_date"], exp[0]["end_date"], exp[0]["current"]) == ("2018-03-01", "", True)
    assert (exp[1]["start_date"], exp[1]["end_date"]) == ("2015-07-01", "2017-12-01")
    assert (sections["education"][0]["start_date"], sections["education"][0]["end_date"]) == ("2011-09-01", "2015-06-01")
    assert sections["certifications"][0]["date"] == "2021-05-01"
