"""TC-RESUME 系列：简历 CRUD + 导入日期归一"""
import pytest

from app.services.ai_service import _normalize_date, _normalize_resume_dates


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
    assert _normalize_date(raw) == expected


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
