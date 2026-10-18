"""TC-JOB 系列：岗位推荐 workflow（结构化画像 → 单次联网搜索 → 代码校验/过滤 → 信封报错）"""
import json
from datetime import date, datetime, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.config import settings
from app.models.job import Job
from app.models.resume import Resume
from app.services.job_service import (
    FALLBACK_POSITION,
    PROFILE_MAX_SKILLS,
    SEARCH_WINDOW_DAYS,
    JobSearchError,
    _clean_job_item,
    _extract_json_array,
    build_search_profile,
    classify_posted_at,
    filter_and_dedupe,
    normalize_url,
    search_jobs,
)

from .conftest import TEST_USER_ID

TODAY = date(2026, 10, 15)  # 纯函数测试固定「今天」，断言才有确定性


def days_ago(n: int) -> str:
    return (TODAY - timedelta(days=n)).isoformat()


def ok_stats(**over) -> dict:
    stats = {"raw": 1, "invalid": 0, "stale": 0, "dup": 0, "unknown": 0, "overseas": 0, "kept": 1}
    stats.update(over)
    return stats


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
            return (
                [{
                    "title": "前端工程师",
                    "company": "腾讯",
                    "city": "深圳",
                    "salary": "20-40K",
                    "experience": "3-5年",
                    "education": "本科",
                    "jd": "精通 React 与 TypeScript",
                    "url": "https://example.com/job/1",
                    "posted_at": "2026-09-20",
                }],
                ok_stats(),
            )

        monkeypatch.setattr("app.api.jobs.search_jobs", fake)

        resp = await client.post("/api/jobs/refresh")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "ok"
        assert "搜到" in data["message"]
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
        text = '```json\n[{"title": "岗位A", "url": "https://a.com", "salary": "20K"}, {"title": "无链接岗位", "url": ""}]\n```'
        items = _extract_json_array(text)
        assert len(items) == 2
        kept = [j for j in (_clean_job_item(i) for i in items) if j]
        assert len(kept) == 1
        assert kept[0]["title"] == "岗位A"
        assert kept[0]["url"] == "https://a.com"
        assert kept[0]["posted_at"] is None

    async def test_extract_distinguishes_failure_from_empty(self):
        """TC-JOB-008: 找不到数组 = None（失败）；`[]` = 模型确实没找到 —— 两者严格区分"""
        assert _extract_json_array("抱歉，没有找到相关岗位") is None
        assert _extract_json_array("") is None
        assert _extract_json_array("[]") == []

    async def test_classify_posted_at_branches(self):
        """TC-JOB-009: 日期真实性校验六分支（含窗口边界 / 未来 / 离谱 / ISO 时间戳）"""
        cases = [
            (days_ago(SEARCH_WINDOW_DAYS), "ok", days_ago(SEARCH_WINDOW_DAYS)),          # 边界：恰好在第 30 天
            (days_ago(SEARCH_WINDOW_DAYS + 1), "stale", days_ago(SEARCH_WINDOW_DAYS + 1)),
            (days_ago(0), "ok", days_ago(0)),
            ((TODAY + timedelta(days=1)).isoformat(), "ok", (TODAY + timedelta(days=1)).isoformat()),  # 时区容差
            ((TODAY + timedelta(days=2)).isoformat(), "unknown", None),                  # 未来太远 → 不可信
            ("2014-12-31", "unknown", None),                                             # 离谱早 → 不可信
            ("2026-09-20T00:00:00", "ok", "2026-09-20"),                                 # ISO 时间戳截 T
            ("上周", "unknown", None),
            (None, "unknown", None),
            ("", "unknown", None),
        ]
        for raw, expected_verdict, expected_date in cases:
            verdict, normalized = classify_posted_at(raw, TODAY)
            assert (verdict, normalized) == (expected_verdict, expected_date), f"raw={raw!r}"

    async def test_filter_and_dedupe(self):
        """TC-JOB-010: 代码层闸门 —— 超窗丢弃 / 不可信保留置空 / url 与 (title,company) 双键去重"""
        items = [
            {"title": "A", "company": "X", "url": "https://a.com/job/1?utm=1", "posted_at": days_ago(5)},
            {"title": "A", "company": "X", "url": "https://other.com/2", "posted_at": None},  # (title,company) 重复
            {"title": "B", "company": "Y", "url": "https://a.com/job/1", "posted_at": None},  # 归一化 url 重复
            {"title": "C", "company": "Z", "url": "https://c.com", "posted_at": days_ago(SEARCH_WINDOW_DAYS + 10)},
            {"title": "D", "company": "W", "url": "https://d.com", "posted_at": "未来"},
            {"title": "", "url": "https://e.com"},  # 信息不完整
        ]
        jobs, stats = filter_and_dedupe(items, TODAY)

        assert [j["title"] for j in jobs] == ["A", "D"]
        assert jobs[0]["posted_at"] == days_ago(5)
        assert jobs[1]["posted_at"] is None
        assert stats == {"raw": 6, "invalid": 1, "stale": 1, "dup": 2, "unknown": 1, "overseas": 0, "kept": 2}

    async def test_normalize_url(self):
        """TC-JOB-011: 去重键归一（剥 query/fragment、host 小写、去尾斜杠；path 大小写保留）"""
        assert normalize_url("https://Example.com/Job/1?utm=1#top") == "https://example.com/Job/1"
        assert normalize_url("https://a.com/jobs/") == "https://a.com/jobs"
        assert normalize_url("https://a.com") == "https://a.com"
        assert normalize_url("not a url") == "not a url"

    async def test_filter_drops_overseas(self):
        """TC-JOB-017: 海外岗位代码层兜底 —— 纯英文城市名 / 海外城市与国家名丢弃；城市未知不猜、保留"""
        items = [
            {"title": "国内岗位", "company": "甲", "url": "https://a.com", "city": "杭州"},
            {"title": "英文城市", "company": "乙", "url": "https://b.com", "city": "Singapore"},
            {"title": "海外城市", "company": "丙", "url": "https://c.com", "city": "东京"},
            {"title": "带国家", "company": "丁", "url": "https://d.com", "city": "美国 · 旧金山"},
            {"title": "城市未知", "company": "戊", "url": "https://e.com"},
        ]
        jobs, stats = filter_and_dedupe(items, TODAY)

        assert [j["title"] for j in jobs] == ["国内岗位", "城市未知"]
        assert stats["overseas"] == 3

    async def test_search_pipeline_end_to_end(self, monkeypatch):
        """TC-JOB-012: 端到端管线（mock 网络层）—— 解析 → 日期校验 → 过滤 → 去重 → stats"""
        monkeypatch.setattr(settings, "deepseek_api_key", "test")
        body = json.dumps([
            {"title": "新岗位", "company": "甲", "url": "https://a.com/job/1", "posted_at": "2026-10-10"},
            {"title": "重复岗位", "company": "乙", "url": "https://a.com/job/1?utm_source=x", "posted_at": None},
            {"title": "过期岗位", "company": "丙", "url": "https://b.com/job/2", "posted_at": "2026-08-01"},
            {"title": "无日期岗位", "company": "丁", "url": "https://c.com/job/3"},
        ])

        async def fake_api(profile):
            return {
                "content": [{"type": "text", "text": f"```json\n{body}\n```"}],
                "usage": {"input_tokens": 10, "output_tokens": 20},
            }

        monkeypatch.setattr("app.services.job_service._call_search_api", fake_api)

        jobs, stats = await search_jobs({"skills": ["React"]}, today=TODAY)

        assert [j["title"] for j in jobs] == ["新岗位", "无日期岗位"]
        assert jobs[0]["posted_at"] == "2026-10-10"
        assert jobs[1]["posted_at"] is None
        assert stats == {"raw": 4, "invalid": 0, "stale": 1, "dup": 1, "unknown": 1, "overseas": 0, "kept": 2}

    async def test_search_no_key_raises_without_network(self, monkeypatch):
        """TC-JOB-013: 无 key → JobSearchError，不触网"""
        monkeypatch.setattr(settings, "deepseek_api_key", "")

        async def must_not_call(profile):
            raise AssertionError("无 key 时不应发起网络请求")

        monkeypatch.setattr("app.services.job_service._call_search_api", must_not_call)

        with pytest.raises(JobSearchError) as exc:
            await search_jobs({})
        assert "未配置" in str(exc.value)

    async def test_search_unparseable_output_raises(self, monkeypatch):
        """TC-JOB-014: 模型输出没有可解析数组 → JobSearchError（≠ empty）"""
        monkeypatch.setattr(settings, "deepseek_api_key", "test")

        async def fake_api(profile):
            return {"content": [{"type": "text", "text": "抱歉，没有找到相关岗位"}]}

        monkeypatch.setattr("app.services.job_service._call_search_api", fake_api)

        with pytest.raises(JobSearchError) as exc:
            await search_jobs({"skills": []}, today=TODAY)
        assert "解析失败" in str(exc.value)

    async def test_refresh_empty_wipes_cache(self, client, db_session, monkeypatch):
        """TC-JOB-015: 模型确实没找到（[]）→ empty 信封 + 缓存清空（不用旧数据冒充新结果）"""
        db_session.add(Job(user_id=TEST_USER_ID, title="旧岗位", company="旧公司", url="https://old.com"))
        await db_session.commit()

        async def empty(profile):
            return [], {"raw": 0, "invalid": 0, "stale": 0, "dup": 0, "unknown": 0, "overseas": 0, "kept": 0}

        monkeypatch.setattr("app.api.jobs.search_jobs", empty)

        resp = await client.post("/api/jobs/refresh")
        data = resp.json()
        assert data["status"] == "empty"
        assert data["jobs"] == []
        assert "没搜到" in data["message"]

        resp2 = await client.get("/api/jobs")
        assert resp2.json() == []

    async def test_error_prunes_expired_cache(self, client, db_session, monkeypatch):
        """TC-JOB-016: error 路径 prune —— 超窗行 / 日期未知但缓存很老的行清掉，新鲜的留下"""
        today = date.today()
        db_session.add(Job(
            user_id=TEST_USER_ID, title="超窗岗位", url="https://a.com/1",
            posted_at=(today - timedelta(days=SEARCH_WINDOW_DAYS + 10)).isoformat(),
        ))
        db_session.add(Job(
            user_id=TEST_USER_ID, title="日期未知但缓存很老", url="https://b.com/2",
            created_at=datetime.now() - timedelta(days=SEARCH_WINDOW_DAYS + 10),
        ))
        db_session.add(Job(
            user_id=TEST_USER_ID, title="新鲜岗位", url="https://c.com/3",
            posted_at=(today - timedelta(days=3)).isoformat(),
        ))
        await db_session.commit()

        async def fail(profile):
            raise JobSearchError("AI 服务未配置，请设置 DEEPSEEK_API_KEY")

        monkeypatch.setattr("app.api.jobs.search_jobs", fail)

        resp = await client.post("/api/jobs/refresh")
        data = resp.json()
        assert data["status"] == "error"
        assert [j["title"] for j in data["jobs"]] == ["新鲜岗位"]
