"""真题库：面试鸭题库抓取 + 读取 + 归属隔离。网络 / AI 全部 mock，不联网不花钱。"""
import asyncio
import json
from contextlib import asynccontextmanager

import pytest

from app.api import truth
from app.models.truth import InterviewPost, TruthQuestion
from app.services import truth_sync
from app.services.mianshiya import MianshiyaError, extract_excerpt, pick_banks
from .conftest import TEST_USER_ID

pytestmark = pytest.mark.asyncio


@pytest.fixture(autouse=True)
def _clear_jobs():
    truth._jobs.clear()
    yield
    truth._jobs.clear()


def _job(user_id: int = TEST_USER_ID) -> dict:
    return {
        "id": "testjob", "user_id": user_id, "status": "running", "stage": "searching",
        "total": 0, "processed": 0, "questions": 0, "failed": 0,
        "ai_ms": 0, "ai_calls": 0, "message": "", "cancel": False,
    }


async def _seed_post(db, *, user_id=TEST_USER_ID, url="https://www.mianshiya.com/bank/1", questions=None):
    post = InterviewPost(
        user_id=user_id, company="字节跳动", title="字节跳动面试题", url=url,
        posted_at="", content="字节跳动面试题库，共 1003 题",
    )
    db.add(post)
    await db.flush()
    for order, (question, original) in enumerate(questions or []):
        db.add(TruthQuestion(
            post_id=post.id, question=question, answer_original=original,
            answer_ai=f"AI 总结：{question}", tech_tags=json.dumps(["前端"], ensure_ascii=False),
            round="", sort_order=order,
        ))
    await db.commit()
    return post


# ─── 面试鸭客户端 ────────────────────────────────────────────────
async def test_extract_excerpt_stops_at_login_wall():
    page = """
    <html><body><div>题目：讲一下 HTTP 缓存</div>
    <div>隐藏答案</div><div>回答重点</div>
    <div>强缓存由 Cache-Control 控制，协商缓存用 ETag。</div>
    <div>点击登录查看完整内容</div><div>扩展知识</div><div>不该出现</div>
    </body></html>"""
    assert extract_excerpt(page) == "强缓存由 Cache-Control 控制，协商缓存用 ETag。"
    assert extract_excerpt("<html><body>没有答案区</body></html>") == ""
    # 另一种登录墙：整块答案都锁着，页面只有「登录后可查看答案 / 去登录」
    walled = """
    <html><body><div>隐藏答案</div><div>回答重点</div>
    <div>登录后可查看答案</div><div>去登录</div></body></html>"""
    assert extract_excerpt(walled) == ""


async def test_pick_banks_prefers_company_bank_and_falls_back_to_tech():
    banks = [
        {"id": "1", "title": "字节跳动面试题", "choiceNum": 1003, "tagList": ["前端"]},
        {"id": "2", "title": "字节跳动后端面经", "choiceNum": 50, "tagList": ["后端"]},
        {"id": "3", "title": "前端热门面试题 200 道", "choiceNum": 956, "tagList": ["前端"]},
        {"id": "4", "title": "空题库", "choiceNum": 0, "tagList": ["前端"]},
    ]
    # 公司 → 精确命中的「X面试题」只要一个，不收同名的面经库和「前端热门」
    assert [b["id"] for b in pick_banks(banks, "字节跳动", "前端")] == ["1"]
    # 没有精确命中 → 退到名字里带公司的库
    assert [b["id"] for b in pick_banks(banks, "字节", "前端")] == ["1", "2"]
    # 没公司 → 按技术标签挑，题量多的在前；第 4 个只是被 limit 截掉
    assert [b["id"] for b in pick_banks(banks, "", "前端")] == ["1", "3"]
    assert pick_banks(banks, "不存在的公司", "前端") == []
    # choiceNum=0 的技术题库仍然要抓：RAG 题库 choiceNum=0，但里面有 20 道面试题
    rag = [{"id": "rag", "title": "RAG 检索增强生成面试题", "choiceNum": 0, "tagList": ["人工智能", "RAG"]}]
    assert [b["id"] for b in pick_banks(rag, "", "RAG")] == ["rag"]


async def test_answer_text_joins_summary_and_points():
    text = truth._answer_text({"summary": "强缓存和协商缓存。", "key_points": ["追问 Cache-Control 优先级"]})
    assert text.startswith("强缓存和协商缓存。")
    assert "**讲解要点**" in text and "- 追问 Cache-Control 优先级" in text
    assert truth._answer_text({"summary": "", "key_points": ["x"]}) == ""


# ─── 读取 ────────────────────────────────────────────────────────
async def test_question_list_filters_and_meta(client, db_session):
    await _seed_post(db_session, questions=[("讲一下 HTTP 缓存", "强缓存和协商缓存……"), ("手写 Promise.all", "")])
    await _seed_post(
        db_session, url="https://www.mianshiya.com/bank/2",
        questions=[("React Fiber 是什么", "Fiber 是……")],
    )

    res = await client.get("/api/truth/questions")
    assert res.status_code == 200
    data = res.json()
    assert data["total"] == 3
    assert {c["name"] for c in data["companies"]} == {"字节跳动"}
    assert any(t["name"] == "前端" for t in data["tech_tags"])

    text = (await client.get("/api/truth/questions", params={"q": "缓存"})).json()
    assert text["total"] == 1 and text["items"][0]["answer_ai"].startswith("AI 总结")

    first_id = text["items"][0]["id"]
    assert (await client.put(f"/api/truth/questions/{first_id}/state", json={"favorite": True})).status_code == 200
    fav = (await client.get("/api/truth/questions", params={"favorite": True})).json()
    assert fav["total"] == 1 and fav["items"][0]["id"] == first_id
    assert fav["items"][0]["favorite"] is True


async def test_question_list_tech_filter_matches_skill_names(client, db_session):
    """技术选项 = 技能库里的具体技能名：大小写不敏感、多词名按词命中、ASCII 按词边界。"""
    post = await _seed_post(db_session)
    rows = [
        ("React 生命周期", ["React"]),
        ("Django ORM 优化", ["Python", "Django"]),
        ("Redis 持久化", ["Redis"]),
        ("DeepSeek 的 MTP 是什么", ["大模型"]),
    ]
    for order, (question, tags) in enumerate(rows):
        db_session.add(TruthQuestion(
            post_id=post.id, question=question, answer_original="", answer_ai="A",
            tech_tags=json.dumps(tags), round="", sort_order=order,
        ))
    await db_session.commit()

    async def questions(tech: str) -> list[str]:
        data = (await client.get("/api/truth/questions", params={"tech": tech})).json()
        return [i["question"] for i in data["items"]]

    assert await questions("react") == ["React 生命周期"]  # 大小写不敏感
    assert await questions("Redis") == ["Redis 持久化"]
    assert await questions("DeepSeek Harness") == ["DeepSeek 的 MTP 是什么"]  # 多词名拆词
    assert await questions("Go") == []  # 词边界：Go 不命中 Django
    assert await questions("软技能") == []
    assert len(await questions("")) == 4


async def test_question_detail_has_siblings_and_404_for_foreign(client, db_session):
    post = await _seed_post(db_session, questions=[("Q1", "A1"), ("Q2", "")])
    qs = (await client.get(f"/api/truth/posts/{post.id}")).json()["questions"]
    detail = (await client.get(f"/api/truth/questions/{qs[1]['id']}")).json()
    assert detail["question"]["question"] == "Q2"
    assert detail["question"]["answer_ai"] == "AI 总结：Q2"
    assert [s["id"] for s in detail["siblings"]] == [qs[0]["id"], qs[1]["id"]]

    foreign = await _seed_post(db_session, user_id=999, url="https://www.mianshiya.com/bank/9")
    assert (await client.get(f"/api/truth/posts/{foreign.id}")).status_code == 404
    assert (await client.get("/api/truth/questions/99999")).status_code == 404


async def test_posts_list_and_detail(client, db_session):
    post = await _seed_post(db_session, questions=[("Q1", "A1"), ("Q2", "")])
    posts = (await client.get("/api/truth/posts")).json()
    assert len(posts) == 1
    assert posts[0]["question_count"] == 2
    assert posts[0]["excerpt"].startswith("字节跳动面试题库")

    detail = (await client.get(f"/api/truth/posts/{post.id}")).json()
    assert detail["title"] == "字节跳动面试题"
    assert len(detail["questions"]) == 2
    assert detail["questions"][1]["answer_ai"] == "AI 总结：Q2"


async def test_refresh_endpoint_single_flight_and_cancel(client, monkeypatch):
    started = []

    async def never_finishes(job, req, factory):
        started.append(job["id"])

    monkeypatch.setattr(truth, "_run_refresh", never_finishes)
    first = (await client.post("/api/truth/refresh", json={"company": "字节跳动", "limit": 3})).json()
    second = (await client.post("/api/truth/refresh", json={"company": "腾讯", "limit": 3})).json()
    assert first["status"] == "running"
    assert first["id"] == second["id"]
    assert len(started) == 1

    assert (await client.get(f"/api/truth/refresh/{first['id']}")).json()["ai_ms"] == 0
    assert (await client.delete(f"/api/truth/refresh/{first['id']}")).status_code == 204
    assert truth._jobs[first["id"]]["cancel"] is True
    assert (await client.get("/api/truth/refresh/nope")).status_code == 404


# ─── 抓取任务 ────────────────────────────────────────────────────
async def test_run_refresh_stores_ai_answer(client, db_session, monkeypatch):
    @asynccontextmanager
    async def factory():
        yield db_session

    async def fake_banks():
        return [{"id": "1", "title": "字节跳动面试题", "choiceNum": 1003,
                 "tagList": ["前端"], "description": "字节面试题库"}]

    async def fake_questions(bank_id, tech, bank_title, limit):
        assert bank_id == "1"
        return [
            {"id": "q1", "title": "讲一下 HTTP 缓存", "tagList": ["前端", "网络"]},
            {"id": "q2", "title": "手写 Promise.all", "tagList": ["前端", "JavaScript"]},
        ]

    async def fake_batch(items, company=""):
        assert company == "字节跳动"
        assert [it["question"] for it in items] == ["讲一下 HTTP 缓存", "手写 Promise.all"]
        return [
            {"summary": f"{it['question']}的总结", "key_points": ["可能追问细节"]}
            for it in items
        ]

    monkeypatch.setattr(truth, "list_banks", fake_banks)
    monkeypatch.setattr(truth, "bank_questions", fake_questions)
    monkeypatch.setattr(truth, "generate_answer_notes_batch", fake_batch)

    job = _job()
    await truth._run_refresh(job, truth.RefreshRequest(company="字节跳动", tech="前端", limit=5), factory)

    assert job["status"] == "done", job
    assert job["total"] == 2 and job["questions"] == 2 and job["failed"] == 0
    assert job["ai_calls"] == 2
    assert job["stage"] == "done"

    data = (await client.get("/api/truth/questions")).json()
    by_q = {i["question"]: i for i in data["items"]}
    assert by_q["讲一下 HTTP 缓存"]["source_question_id"] == "q1"
    assert by_q["讲一下 HTTP 缓存"]["answer_ai"].startswith("讲一下 HTTP 缓存的总结")
    assert by_q["手写 Promise.all"]["answer_ai"].startswith("手写 Promise.all的总结")
    assert by_q["手写 Promise.all"]["company"] == "字节跳动"
    assert by_q["手写 Promise.all"]["tech_tags"] == ["前端", "JavaScript"]
    assert data["items"][0]["post_url"] == "https://www.mianshiya.com/bank/1"

    # 再抓一次：同一题库同题已存在 → 不再入库、也不再调 AI
    again = _job()
    await truth._run_refresh(again, truth.RefreshRequest(company="字节跳动", tech="前端"), factory)
    assert again["status"] == "done" and again["total"] == 0
    assert again["ai_calls"] == 0
    assert (await client.get("/api/truth/questions")).json()["total"] == 2


async def test_run_refresh_dedupes_same_question_across_banks(client, db_session, monkeypatch):
    """同一道题在两个题库（题源 id 不同）只入一次库。"""
    @asynccontextmanager
    async def factory():
        yield db_session

    async def fake_banks():
        return [
            {"id": "1", "title": "前端面试题", "tagList": ["前端"], "description": ""},
            {"id": "2", "title": "JavaScript 面试题", "tagList": ["前端", "JS"], "description": ""},
        ]

    async def fake_questions(bank_id, tech, bank_title, limit):
        assert bank_id in {"1", "2"}
        # 两个题库各有一道同名题，但题源 id 不同
        return [{"id": f"q-{bank_id}", "title": "讲一下 HTTP 缓存", "tagList": ["前端"]}]

    async def fake_batch(items, company=""):
        return [{"summary": f"{it['question']} 的答案", "key_points": []} for it in items]

    monkeypatch.setattr(truth, "list_banks", fake_banks)
    monkeypatch.setattr(truth, "bank_questions", fake_questions)
    monkeypatch.setattr(truth, "generate_answer_notes_batch", fake_batch)

    job = _job()
    await truth._run_refresh(job, truth.RefreshRequest(company="", tech="前端", limit=5), factory)

    assert job["status"] == "done", job
    assert job["total"] == 1 and job["questions"] == 1
    data = (await client.get("/api/truth/questions")).json()
    assert data["total"] == 1
    assert data["items"][0]["question"] == "讲一下 HTTP 缓存"


async def test_run_refresh_batches_ai_calls(client, db_session, monkeypatch):
    """5 题拆成 4 + 1 两次 AI 调用（单题一次调用 5–6 秒，合批省时间）。"""
    @asynccontextmanager
    async def factory():
        yield db_session

    sizes: list[int] = []

    async def fake_banks():
        return [{"id": "1", "title": "字节跳动面试题", "choiceNum": 1003, "tagList": ["前端"]}]

    async def fake_questions(bank_id, tech, bank_title, limit):
        return [{"id": f"q{i}", "title": f"Q{i}", "tagList": ["前端"]} for i in range(5)]

    async def fake_batch(items, company=""):
        sizes.append(len(items))
        return [{"summary": f"{it['question']} 的答案", "key_points": []} for it in items]

    monkeypatch.setattr(truth, "list_banks", fake_banks)
    monkeypatch.setattr(truth, "bank_questions", fake_questions)
    monkeypatch.setattr(truth, "generate_answer_notes_batch", fake_batch)

    job = _job()
    await truth._run_refresh(job, truth.RefreshRequest(company="字节跳动", tech="前端", limit=5), factory)

    assert job["status"] == "done", job
    assert sorted(sizes) == [1, 4]
    assert job["ai_calls"] == 5 and job["questions"] == 5


async def test_run_refresh_runs_batches_concurrently(client, db_session, monkeypatch):
    """8 题 = 2 批，两批并发跑；入库仍逐题提交。"""
    @asynccontextmanager
    async def factory():
        yield db_session

    in_flight = 0
    peak = 0
    lock = asyncio.Lock()

    async def fake_banks():
        return [{"id": "1", "title": "字节跳动面试题", "choiceNum": 1003, "tagList": ["前端"]}]

    async def fake_questions(bank_id, tech, bank_title, limit):
        return [{"id": f"q{i}", "title": f"Q{i}", "tagList": ["前端"]} for i in range(8)]

    async def fake_batch(items, company=""):
        nonlocal in_flight, peak
        async with lock:
            in_flight += 1
            peak = max(peak, in_flight)
        await asyncio.sleep(0.05)
        async with lock:
            in_flight -= 1
        return [{"summary": f"{it['question']} 的答案", "key_points": []} for it in items]

    monkeypatch.setattr(truth, "list_banks", fake_banks)
    monkeypatch.setattr(truth, "bank_questions", fake_questions)
    monkeypatch.setattr(truth, "generate_answer_notes_batch", fake_batch)

    job = _job()
    await truth._run_refresh(job, truth.RefreshRequest(company="字节跳动", tech="前端", limit=8), factory)

    assert job["status"] == "done", job
    assert job["questions"] == 8 and job["processed"] == 8
    assert peak > 1, "AI 批次退化成串行了"
    assert (await client.get("/api/truth/posts")).json()[0]["question_count"] == 8


async def test_run_refresh_one_empty_answer_does_not_drop_the_batch(client, db_session, monkeypatch):
    """一批里某题没产出 → 只算这题失败，同批其他题照常入库。"""
    @asynccontextmanager
    async def factory():
        yield db_session

    async def fake_banks():
        return [{"id": "1", "title": "字节跳动面试题", "choiceNum": 1003, "tagList": ["前端"]}]

    async def fake_questions(bank_id, tech, bank_title, limit):
        return [{"id": "q1", "title": "Q1", "tagList": ["前端"]},
                {"id": "q2", "title": "Q2", "tagList": ["前端"]}]

    async def half_filled(items, company=""):
        return [
            {"summary": f"{it['question']} 的答案", "key_points": []} if it["question"] == "Q1"
            else {"summary": "", "key_points": []}
            for it in items
        ]

    monkeypatch.setattr(truth, "list_banks", fake_banks)
    monkeypatch.setattr(truth, "bank_questions", fake_questions)
    monkeypatch.setattr(truth, "generate_answer_notes_batch", half_filled)

    job = _job()
    await truth._run_refresh(job, truth.RefreshRequest(company="字节跳动", tech="前端"), factory)
    assert job["status"] == "done"
    assert job["questions"] == 1 and job["failed"] == 1
    assert (await client.get("/api/truth/questions")).json()["total"] == 1


async def test_run_refresh_mianshiya_failure_sets_error(client, db_session, monkeypatch):
    @asynccontextmanager
    async def factory():
        yield db_session

    async def boom():
        raise MianshiyaError("面试鸭接口调用失败：connection refused")

    monkeypatch.setattr(truth, "list_banks", boom)
    job = _job()
    await truth._run_refresh(job, truth.RefreshRequest(company="字节跳动", tech="前端"), factory)
    assert job["status"] == "error"
    assert "connection refused" in job["message"]


async def test_run_refresh_no_questions_is_done_with_message(client, db_session, monkeypatch):
    @asynccontextmanager
    async def factory():
        yield db_session

    async def fake_banks():
        return [{"id": "1", "title": "字节跳动面试题", "choiceNum": 1003, "tagList": ["前端"]}]

    async def fake_questions(bank_id, tech, bank_title, limit):
        return []

    monkeypatch.setattr(truth, "list_banks", fake_banks)
    monkeypatch.setattr(truth, "bank_questions", fake_questions)

    job = _job()
    await truth._run_refresh(job, truth.RefreshRequest(company="字节跳动", tech="前端"), factory)
    assert job["status"] == "done"
    assert "没有新的题目" in job["message"]
    assert (await client.get("/api/truth/questions")).json()["total"] == 0


async def test_run_refresh_ai_failure_counts_failed(client, db_session, monkeypatch):
    @asynccontextmanager
    async def factory():
        yield db_session

    async def fake_banks():
        return [{"id": "1", "title": "字节跳动面试题", "choiceNum": 1003, "tagList": ["前端"]}]

    async def fake_questions(bank_id, tech, bank_title, limit):
        return [{"id": "q1", "title": "Q1", "tagList": ["前端"]}]

    async def no_notes(items, company=""):
        return [{"summary": "", "key_points": []} for _ in items]

    monkeypatch.setattr(truth, "list_banks", fake_banks)
    monkeypatch.setattr(truth, "bank_questions", fake_questions)
    monkeypatch.setattr(truth, "generate_answer_notes_batch", no_notes)

    job = _job()
    await truth._run_refresh(job, truth.RefreshRequest(company="字节跳动", tech="前端"), factory)
    assert job["status"] == "error"
    assert job["failed"] == 1 and job["questions"] == 0
    assert (await client.get("/api/truth/questions")).json()["total"] == 0


# ─── 被动同步（加技能时）────────────────────────────────────────
async def test_passive_sync_stores_questions_and_caches_ai_answers(
    client, db_session, monkeypatch
):
    @asynccontextmanager
    async def factory():
        yield db_session

    calls: list[list[str]] = []

    async def fake_banks():
        return [
            {"id": "1", "title": "RAG 检索增强生成面试题", "tagList": ["RAG"], "description": "RAG 题库"},
            {"id": "2", "title": "大模型应用面试题", "tagList": ["RAG", "LLM"], "description": ""},
        ]

    def fake_pick(banks, company, tech, limit=20):
        return banks

    async def fake_questions(bank_id, tech, bank_title, limit):
        # 两个题库都有同样两道题（题源 id 不同）→ 第二次命中应按题面跳过
        suffix = "" if bank_id == "1" else "b"
        return [
            {"id": f"q1{suffix}", "title": "什么是 RAG", "tagList": ["RAG"]},
            {"id": f"q2{suffix}", "title": "RAG 的检索流程", "tagList": ["RAG"]},
        ]

    async def fake_notes(items, company=""):
        calls.append([it["question"] for it in items])
        return [{"summary": f"{it['question']} 的讲解", "key_points": ["追问"]} for it in items]

    async def no_external(skill_name, limit=20):
        return []

    monkeypatch.setattr(truth_sync, "async_session", factory)
    monkeypatch.setattr(truth_sync, "list_banks", fake_banks)
    monkeypatch.setattr(truth_sync, "pick_banks", fake_pick)
    monkeypatch.setattr(truth_sync, "bank_questions", fake_questions)
    monkeypatch.setattr(truth_sync, "fetch_external_questions", no_external)
    monkeypatch.setattr(truth_sync, "generate_answer_notes_batch", fake_notes)

    await truth_sync.sync_skill_questions(TEST_USER_ID, 1, "RAG")
    data = (await client.get("/api/truth/questions")).json()
    assert data["total"] == 2
    assert {i["source_question_id"] for i in data["items"]} == {"q1", "q2"}
    assert all(i["answer_ai"] for i in data["items"])
    assert len(calls) == 1

    # 再同步一次：已有题且已有讲解 → 不重复入库、不再调 AI
    await truth_sync.sync_skill_questions(TEST_USER_ID, 1, "RAG")
    assert (await client.get("/api/truth/questions")).json()["total"] == 2
    assert len(calls) == 1


async def test_truth_sync_answer_markdown():
    text = truth_sync._answer_markdown({"summary": "S", "key_points": ["A", "B"]})
    assert text.startswith("S")
    assert "**讲解要点**" in text and "- A" in text and "- B" in text
    assert truth_sync._answer_markdown({"summary": "", "key_points": []}) == ""


async def test_external_source_question_parsing():
    from app.services.interview_sources import parse_markdown_questions, parse_nowcoder_content

    md = """# AI Interview
## What is RAG?
RAG 是检索增强生成。
## How does retrieval work?
先召回再拼接上下文。
- 不用向量数据库可以吗？
## License
MIT
"""
    qs = parse_markdown_questions(md)
    assert [q["question"] for q in qs] == [
        "What is RAG?",
        "How does retrieval work?",
        "不用向量数据库可以吗？",
    ]
    assert "RAG 是检索增强生成" in qs[0]["context"]

    nc = "RAG 主要解决什么问题？ 它解决私有知识和幻觉。 如何评估 RAG？ 看召回率和答案忠实度。"
    nqs = parse_nowcoder_content(nc)
    assert [q["question"] for q in nqs] == ["RAG 主要解决什么问题？", "如何评估 RAG？"]


async def test_question_note_and_anki_rating(client, db_session):
    post = await _seed_post(db_session, questions=[("Q1", "")])
    questions = (await client.get(f"/api/truth/posts/{post.id}")).json()["questions"]
    qid = questions[0]["id"]

    res = await client.put(f"/api/truth/questions/{qid}/state", json={
        "note": "我的理解", "review_rating": "good",
    })
    assert res.status_code == 200
    data = res.json()
    assert data["note"] == "我的理解"
    assert data["familiar"] is True
    assert data["review_interval"] == 4
    assert data["review_count"] == 1
    assert data["review_due"] is not None

    again = (await client.put(f"/api/truth/questions/{qid}/state", json={
        "review_rating": "again",
    })).json()
    assert again["familiar"] is False
    assert again["review_interval"] == 1
    assert again["review_count"] == 2
