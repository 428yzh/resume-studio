"""TC-JD 系列：JD 分析"""
import io
import json
import pytest
from PIL import Image


@pytest.mark.asyncio
class TestJDAnalysis:
    async def test_analyze_jd(self, client):
        """TC-JD-001: POST /api/jd/analyze 分析 JD（无 AI key 时返回默认结果）"""
        resp = await client.post("/api/jd/analyze", json={
            "jd_text": "招聘前端工程师，要求熟悉 React、TypeScript、Node.js",
            "company": "测试公司",
            "position": "前端工程师",
        })
        assert resp.status_code == 200
        data = resp.json()
        assert data["company"] == "测试公司"
        assert data["position"] == "前端工程师"
        assert "tech_stack" in data

    async def test_list_analyses(self, client):
        """TC-JD-002: GET /api/jd/analyses 列出分析记录"""
        await client.post("/api/jd/analyze", json={"jd_text": "JD 1"})
        await client.post("/api/jd/analyze", json={"jd_text": "JD 2"})

        resp = await client.get("/api/jd/analyses")
        assert resp.status_code == 200
        assert len(resp.json()) == 2

    async def test_get_analysis_detail(self, client):
        """TC-JD-003: GET /api/jd/analyses/:id 获取分析详情"""
        created = await client.post("/api/jd/analyze", json={"jd_text": "测试 JD"})
        analysis_id = created.json()["id"]

        resp = await client.get(f"/api/jd/analyses/{analysis_id}")
        assert resp.status_code == 200
        assert resp.json()["jd_text"] == "测试 JD"

    async def test_update_analysis_title(self, client):
        """TC-JD-007: PUT /api/jd/analyses/:id 重命名 title 需真正落库

        title 不是 jd_analyses 的列，它从 analysis_result["suggested_title"] 派生，
        所以重命名必须写回 JSON 字段，否则静默失效。
        """
        created = await client.post("/api/jd/analyze", json={"jd_text": "测试 JD"})
        analysis_id = created.json()["id"]

        resp = await client.put(
            f"/api/jd/analyses/{analysis_id}",
            json={"title": "我的自定义标题", "company": "改后的公司", "position": "改后的岗位"},
        )
        assert resp.status_code == 200
        assert resp.json()["title"] == "我的自定义标题"

        # 重新拉取，确认不是只在响应里改了
        detail = await client.get(f"/api/jd/analyses/{analysis_id}")
        assert detail.json()["title"] == "我的自定义标题"
        assert detail.json()["company"] == "改后的公司"
        assert detail.json()["position"] == "改后的岗位"

    async def test_update_analysis_missing(self, client):
        """TC-JD-008: PUT /api/jd/analyses/:id 不存在的记录返回 404"""
        resp = await client.put("/api/jd/analyses/99999", json={"title": "x"})
        assert resp.status_code == 404

    async def test_analyze_jd_returns_five_insights(self, monkeypatch):
        """TC-JD-009: 分析结果是固定的五个维度（业务 / 团队 / 职级 / 薪资 / 产出）

        这五条是结果页的主内容；prompt 里漏一条，AI 就退回成泛泛的「职位概述」。
        """
        from types import SimpleNamespace
        from app.services import ai_service

        titles = ["业务在做什么", "团队缺什么人", "职级与经验要求", "薪资范围暗示的定位", "岗位的真实产出"]
        captured = {}

        class FakeCompletions:
            async def create(self, **kwargs):
                captured.update(kwargs)
                content = json.dumps({
                    "suggested_title": "前端工程师",
                    "insights": [{"title": t, "content": "判断 + 依据"} for t in titles],
                    "tech_stack": [], "key_requirements": [],
                })
                return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])

        monkeypatch.setattr(
            ai_service, "_get_client",
            lambda: SimpleNamespace(chat=SimpleNamespace(completions=FakeCompletions())),
        )

        result = await ai_service.analyze_jd("招聘前端工程师，薪资 20-30k。")

        assert [i["title"] for i in result["insights"]] == titles
        system = captured["messages"][0]["content"]
        for t in titles:
            assert t in system
        assert captured["max_tokens"] >= 4096  # 五条 insight + 技术栈，3000 会截断

    async def test_analyze_image_no_file(self, client):
        """TC-JD-004: POST /api/jd/analyze-image 未上传文件返回 422"""
        resp = await client.post("/api/jd/analyze-image")
        assert resp.status_code == 422

    async def test_analyze_image_not_image(self, client):
        """TC-JD-005: POST /api/jd/analyze-image 非图片文件返回 400"""
        resp = await client.post(
            "/api/jd/analyze-image",
            files=[("file", ("test.txt", b"not an image", "text/plain"))],
        )
        assert resp.status_code == 400
        assert "图片" in resp.json()["detail"]

    async def test_analyze_image_white_empty(self, client):
        """TC-JD-006: POST /api/jd/analyze-image 空白图片返回 400"""
        img = Image.new("RGB", (100, 50), "white")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)

        resp = await client.post(
            "/api/jd/analyze-image",
            files=[("file", ("test.png", buf.read(), "image/png"))],
            data={"company": "测试公司", "position": "前端工程师"},
        )
        # OCR extracts nothing from a pure white image → 400
        assert resp.status_code == 400
        assert "无法" in resp.json()["detail"] or "文字" in resp.json()["detail"]
