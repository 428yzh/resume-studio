"""TC-JOB 系列：岗位推荐 workflow（结构化画像 → 单次联网搜索 → 字段白名单 → 信封报错）

渠道 / 地域 / 在招时间由 prompt 约束，代码层不再过滤；只保留字段完整性校验与日志打点。
"""
import json
import logging
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.config import settings
from app.models.job import Job
from app.models.resume import Resume
from app.services.job_service import (
    FALLBACK_POSITION,
    PROFILE_MAX_SKILLS,
    SEARCH_SYSTEM_PROMPT,
    JobSearchError,
    _clean_job_item,
    _extract_json_array,
    _search_request,
    build_search_profile,
    search_jobs,
)

from .conftest import TEST_USER_ID


@pytest.mark.asyncio
class TestJobs:
    async def test_list_empty(self, client):
        """TC-JOB-001: GET /api/jobs 无数据时返回空列表"""
        resp = await client.get("/api/jobs")
        assert resp.status_code == 200
        assert resp.json() == []

    async def test_refresh_error_envelope_keeps_old(self, client, db_session, monkeypatch):
        """TC-JOB-002: 搜索失败 → error 信封 + 旧缓存保留（不再静默装成功）"""
        db_session.add(Job(user_id=TEST_USER_ID, title="旧岗位", company="旧公司", url="https://old.com"))
        await db_session.commit()

        async def fail(profile):
            raise JobSearchError("AI 服务未配置，请设置 DEEPSEEK_API_KEY")

        monkeypatch.setattr("app.api.jobs.search_jobs", fail)

        resp = await client.post("/api/jobs/refresh")
        assert resp.status_code == 200  # 失败语义在信封里，HTTP 恒 200
        data = resp.json()
        assert data["status"] == "error"
        assert "AI 服务未配置" in data["message"]
        assert len(data["jobs"]) == 1
        assert data["jobs"][0]["title"] == "旧岗位"

        resp2 = await client.get("/api/jobs")
        assert len(resp2.json()) == 1

    async def test_refresh_replaces_old(self, client, db_session, monkeypatch):
        """TC-JOB-003: 搜索成功 → ok 信封 + 替换旧数据（含 posted_at 落库）"""
        db_session.add(Job(user_id=TEST_USER_ID, title="旧岗位", company="旧公司", url="https://old.com"))
        await db_session.commit()

        async def fake(profile):
            return [{
                "title": "前端工程师",
                "company": "腾讯",
                "city": "深圳",
                "salary": "20-40K",
                "experience": "3-5年",
                "education": "本科",
                "jd": "精通 React 与 TypeScript",
                "url": "https://example.com/job/1",
                "posted_at": "2026-09-20",
            }]

        monkeypatch.setattr("app.api.jobs.search_jobs", fake)

        resp = await client.post("/api/jobs/refresh")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "ok"
        assert data["message"] == "岗位已更新"
        assert len(data["jobs"]) == 1
        assert data["jobs"][0]["posted_at"] == "2026-09-20"

        # 旧数据已被替换
        resp2 = await client.get("/api/jobs")
        assert len(resp2.json()) == 1
        assert resp2.json()[0]["title"] == "前端工程师"

    async def test_list_returns_saved(self, client, db_session):
        """TC-JOB-004: GET /api/jobs 返回已缓存岗位（posted_at 可为 null = 日期未知）"""
        db_session.add(Job(user_id=TEST_USER_ID, title="缓存岗位", company="字节", city="北京", url="https://bytedance.com/job"))
        await db_session.commit()

        resp = await client.get("/api/jobs")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) == 1
        assert data[0]["title"] == "缓存岗位"
        assert data[0]["company"] == "字节"
        assert data[0]["posted_at"] is None

    async def test_build_profile_from_resumes_and_skills(self, db_session):
        """TC-JOB-005: 画像三源合并（目标岗位 / header.title 兜底 / 技能块 / 项目技术栈 / 技能库）"""
        db_session.add(Resume(
            title="前端简历", target_position="前端工程师", target_company="腾讯",
            sections=json.dumps({
                "header": {"title": "高级前端"},
                "skills": [{"name": "React"}, "TypeScript"],
                "projects": [{"tech_stack": "Next.js、Node.js, CI/CD"}],
            }),
        ))
        db_session.add(Resume(
            title="兜底简历",
            sections=json.dumps({"header": {"title": "后端工程师"}, "skills": [{"name": "python"}]}),
        ))
        await db_session.commit()
        resumes = (await db_session.execute(select(Resume))).scalars().all()

        profile = build_search_profile(list(resumes), ["技能库技能", "REACT"])

        assert profile["target_positions"] == ["前端工程师", "后端工程师"]  # 第二条走 header.title 兜底
        assert profile["target_companies"] == ["腾讯"]
        lower = [s.lower() for s in profile["skills"]]
        for expected in ("react", "typescript", "next.js", "node.js", "ci/cd", "python", "技能库技能"):
            assert expected in lower, f"缺技能 {expected}"
        assert lower.count("react") == 1  # 技能块与技能库重名 → 忽略大小写去重
        assert "ci" not in lower  # CI/CD 不被 `/` 切碎

    async def test_build_profile_skill_cap(self):
        """TC-JOB-005b: 三源合并后技能截断到 PROFILE_MAX_SKILLS"""
        resume = SimpleNamespace(
            target_position="", target_company="",
            sections=json.dumps({"skills": [{"name": f"S{i}"} for i in range(20)]}),
        )
        profile = build_search_profile([resume], ["库技能A", "库技能B"])
        assert len(profile["skills"]) == PROFILE_MAX_SKILLS

    async def test_build_profile_empty_fallback(self):
        """TC-JOB-006: 画像全空 → 兜底搜索词"""
        profile = build_search_profile([], [])
        assert profile["target_positions"] == [FALLBACK_POSITION]
        assert profile["skills"] == []

    async def test_extract_and_clean_items(self):
        """TC-JOB-007: 解析模型输出（含 ```json 代码块）+ 字段白名单过滤"""
        text = ('```json\n[{"title": "岗位A", "company": "甲公司", "url": "https://a.com", "salary": "20K"}, '
                '{"title": "无链接岗位", "company": "乙公司", "url": ""}, '
                '{"title": "无公司岗位", "url": "https://c.com"}]\n```')
        items = _extract_json_array(text)
        assert len(items) == 3
        kept = [j for j in (_clean_job_item(i) for i in items) if j]
        assert len(kept) == 1
        assert kept[0]["title"] == "岗位A"
        assert kept[0]["company"] == "甲公司"
        assert kept[0]["url"] == "https://a.com"
        assert kept[0]["posted_at"] is None

    async def test_extract_distinguishes_failure_from_empty(self):
        """TC-JOB-008: 找不到数组 = None（失败）；`[]` = 模型确实没找到 —— 两者严格区分"""
        assert _extract_json_array("抱歉，没有找到相关岗位") is None
        assert _extract_json_array("") is None
        assert _extract_json_array("[]") == []

    async def test_prompt_limits_channels(self):
        """TC-JOB-009: 渠道约束写进 prompt —— 六个招聘渠道 + 排除学校就业网/校招/内推/聚合页"""
        for channel in ("zhipin.com", "liepin.com", "lagou.com", "zhaopin.com", "51job.com", "公司官网社招页"):
            assert channel in SEARCH_SYSTEM_PROMPT, f"缺渠道 {channel}"
        for banned in ("edu.cn", "校园招聘", "内推", "referral", "面经", "aggregator"):
            assert banned in SEARCH_SYSTEM_PROMPT, f"缺排除项 {banned}"
        assert "mainland China" in SEARCH_SYSTEM_PROMPT

    async def test_search_request_is_json_serializable(self):
        """TC-JOB-014: 请求体要能直接 json 序列化（httpx json= 会炸 set）"""
        req = _search_request({"skills": ["React"]})
        json.dumps(req)  # 抛 TypeError = 请求根本发不出去
        assert req["thinking"] == {"type": "disabled"}

    async def test_search_pipeline_end_to_end(self, monkeypatch, caplog):
        """TC-JOB-012: 端到端管线（mock 网络层）—— 解析 → 字段白名单 → 日期归一；坏条目打日志不拦批"""
        monkeypatch.setattr(settings, "deepseek_search_api_key", "test")
        body = json.dumps([
            {"title": "新岗位", "company": "甲", "url": "https://a.com/job/1", "posted_at": "2026-10-10T09:00:00"},
            {"title": "无日期岗位", "company": "丁", "url": "https://c.com/job/3", "posted_at": "3天前"},
            {"title": "无公司岗位", "url": "https://b.com/job/2", "posted_at": "2026-10-01"},
        ])

        async def fake_api(profile):
            return {
                "content": [{"type": "text", "text": f"```json\n{body}\n```"}],
                "usage": {"input_tokens": 10, "output_tokens": 20},
            }

        monkeypatch.setattr("app.services.job_service._call_search_api", fake_api)

        with caplog.at_level(logging.WARNING, logger="app.services.job_service"):
            jobs = await search_jobs({"skills": ["React"]})

        assert [j["title"] for j in jobs] == ["新岗位", "无日期岗位"]
        assert jobs[0]["posted_at"] == "2026-10-10"  # ISO 时间戳归一到日期
        assert jobs[1]["posted_at"] is None  # 解析不了 = 日期未知
        assert "skip malformed job item" in caplog.text  # 坏条目只打点

    async def test_search_no_key_raises_without_network(self, monkeypatch):
        """TC-JOB-013: 无 key → JobSearchError，不触网"""
        monkeypatch.setattr(settings, "deepseek_search_api_key", "")

        async def must_not_call(profile):
            raise AssertionError("无 key 时不应发起网络请求")

        monkeypatch.setattr("app.services.job_service._call_search_api", must_not_call)

        with pytest.raises(JobSearchError) as exc:
            await search_jobs({})
        assert "未配置" in str(exc.value)

    async def test_search_unparseable_output_raises(self, monkeypatch):
        """TC-JOB-014: 模型输出没有可解析数组 → JobSearchError（≠ empty）"""
        monkeypatch.setattr(settings, "deepseek_search_api_key", "test")

        async def fake_api(profile):
            return {"content": [{"type": "text", "text": "抱歉，没有找到相关岗位"}]}

        monkeypatch.setattr("app.services.job_service._call_search_api", fake_api)

        with pytest.raises(JobSearchError) as exc:
            await search_jobs({"skills": []})
        assert "解析失败" in str(exc.value)

    async def test_refresh_empty_wipes_cache(self, client, db_session, monkeypatch):
        """TC-JOB-015: 模型确实没找到（[]）→ empty 信封 + 缓存清空（不用旧数据冒充新结果）"""
        db_session.add(Job(user_id=TEST_USER_ID, title="旧岗位", company="旧公司", url="https://old.com"))
        await db_session.commit()

        async def empty(profile):
            return []

        monkeypatch.setattr("app.api.jobs.search_jobs", empty)

        resp = await client.post("/api/jobs/refresh")
        data = resp.json()
        assert data["status"] == "empty"
        assert data["jobs"] == []
        assert "没搜到" in data["message"]

        resp2 = await client.get("/api/jobs")
        assert resp2.json() == []
