"""TC-CHAT 系列：学习答疑（原「问一问」，2026-11-13 改成纯问答）

语境不再是用户笔记，而是：技能备注 + 这块图谱 + **这块已生成的 AI 讲解**。
不要求先写笔记；服务端无状态、不落库。SSE 事件 {content, done} 逐字块，失败在收尾事件带 error。
"""
import json
import types

import pytest

from app.services import ai_service

# 单元 1 分到的块：1（含子节点 1.1）+ 2
GRAPH = [
    {"id": "1", "title": "循环驱动结构", "children": [{"id": "1.1", "title": "消息循环", "children": []}]},
    {"id": "2", "title": "响应解析", "children": []},
    {"id": "3", "title": "别的单元的地盘", "children": []},
]

EXPLAIN = "这块讲循环怎么起来的：靠 while 轮询消息队列，每条消息交给对应的处理器。"


async def _seed(client, db_session, monkeypatch, *, explanation=EXPLAIN, graph=GRAPH, with_plan=True):
    """建技能 → 生成图谱 → 写学习计划（单元 1 = 节点 1,2）→ 写一份 AI 讲解缓存"""
    skill_id = (await client.post("/api/skills", json={"name": "TC-CHAT 临时技能", "notes": "测试用"})).json()["id"]

    async def fake_graph(name, notes=""):
        return {"nodes": graph, "degraded": False, "issues": []}

    monkeypatch.setattr("app.api.skills.generate_knowledge_graph", fake_graph)
    await client.post(f"/api/skills/{skill_id}/graph")

    if with_plan:
        from app.models.skill import Skill
        skill = await db_session.get(Skill, skill_id)
        skill.learning_plan = json.dumps(
            {"required_level": "熟悉", "milestones": [], "steps": [
                {"step": 1, "title": "循环与解析", "description": "", "estimated_hours": 2,
                 "topics": [], "node_ids": ["1", "2"]},
            ]},
            ensure_ascii=False,
        )
        await db_session.commit()

    if explanation is not None:
        await client.put("/api/ai/cache", json={"key": f"explain_v2__{skill_id}__step1", "value": explanation})
    return skill_id


def _parse_sse(text: str) -> list[dict]:
    return [json.loads(line[6:]) for line in text.splitlines() if line.startswith("data: ")]


async def _chat(client, skill_id, messages, unit_key="1,2"):
    async with client.stream(
        "POST", f"/api/skills/{skill_id}/notes/chat", json={"unit_key": unit_key, "messages": messages}
    ) as resp:
        text = ""
        async for chunk in resp.aiter_text():
            text += chunk
    return resp.status_code, text


def _chunk(content):
    delta = type("Delta", (), {"content": content})()
    return type("Chunk", (), {"choices": [type("Choice", (), {"delta": delta})()]})()


def _stub_client(contents=("好",), error_after=None):
    """假 openai client（越过审计补丁）：create 返回可控假流，并记下每次收到的 kwargs"""
    calls = []

    async def create(**kwargs):
        calls.append(kwargs)

        async def gen():
            for c in contents:
                yield _chunk(c)
            if error_after:
                raise error_after

        return gen()

    client = types.SimpleNamespace(
        chat=types.SimpleNamespace(completions=types.SimpleNamespace(create=create))
    )
    return client, calls


# ─── 路由层：语境 / 门槛 ───────────────────────────────────


@pytest.mark.asyncio
async def test_chat_passes_graph_and_explanation(client, db_session, monkeypatch):
    """TC-CHAT-001: 语境 = 技能备注 + 这块图谱（带 id）+ 已生成的 AI 讲解；不再要笔记"""
    skill_id = await _seed(client, db_session, monkeypatch)
    seen = {}

    async def fake_chat(skill_name, skill_notes, explanation, graph_block="", messages=None, level="", topics_context="", focus_text="", ancestors=None):
        seen.update(
            skill_name=skill_name, skill_notes=skill_notes,
            explanation=explanation, block=graph_block, messages=messages, level=level,
        )
        yield json.dumps({"content": "靠 while 轮询", "done": False})
        yield json.dumps({"content": "", "done": True})

    monkeypatch.setattr("app.api.skills.notes_chat_stream", fake_chat)

    try:
        status, text = await _chat(client, skill_id, [])
        assert status == 200
        events = _parse_sse(text)
        assert events[0]["content"] == "靠 while 轮询"
        assert events[-1]["done"] is True
        # 块里只有这个单元的节点，别的单元的地盘（节点 3）不能进内容边界
        assert "1.1  消息循环" in seen["block"]
        assert "别的单元" not in seen["block"]
        # 讲解原文当语境 —— 这是新口径的核心
        assert "while 轮询消息队列" in seen["explanation"]
        assert seen["skill_notes"] == "测试用"
        assert seen["level"] == "熟悉"   # 学习计划的掌握要求进语境，决定讲多深
        assert seen["messages"] == []
    finally:
        await client.delete(f"/api/skills/{skill_id}")


@pytest.mark.asyncio
async def test_chat_works_without_note(client, db_session, monkeypatch):
    """TC-CHAT-002: 没写过笔记也能问（2026-11-13 去掉了「必须先有笔记」的 400）"""
    skill_id = await _seed(client, db_session, monkeypatch)
    seen = {}

    async def fake_chat(skill_name, skill_notes, explanation, graph_block="", messages=None, level="", topics_context="", focus_text="", ancestors=None):
        seen["block"] = graph_block
        yield json.dumps({"content": "好", "done": False})
        yield json.dumps({"content": "", "done": True})

    monkeypatch.setattr("app.api.skills.notes_chat_stream", fake_chat)

    try:
        # 单元 3 没有笔记、也不在学习计划里 → 照样 200，只是没有讲解可当语境
        status, _ = await _chat(client, skill_id, [], unit_key="3")
        assert status == 200
        assert seen["block"]  # 图谱块还是取到了（节点 3）
    finally:
        await client.delete(f"/api/skills/{skill_id}")


@pytest.mark.asyncio
async def test_chat_not_found(client):
    """TC-CHAT-003: 技能不存在 → 404"""
    resp = await client.post("/api/skills/999999/notes/chat", json={"unit_key": "1", "messages": []})
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_chat_reads_latest_explanation_each_turn(client, db_session, monkeypatch):
    """TC-CHAT-004: 对话是记录，语境是实时的 —— 重新生成讲解后，下一轮用新内容"""
    skill_id = await _seed(client, db_session, monkeypatch)
    seen = []

    async def fake_chat(skill_name, skill_notes, explanation, graph_block="", messages=None, level="", topics_context="", focus_text="", ancestors=None):
        seen.append(explanation)
        yield json.dumps({"content": "好", "done": False})
        yield json.dumps({"content": "", "done": True})

    monkeypatch.setattr("app.api.skills.notes_chat_stream", fake_chat)

    try:
        await _chat(client, skill_id, [])
        await client.put(
            "/api/ai/cache",
            json={"key": f"explain_v2__{skill_id}__step1", "value": "改成了事件驱动：注册回调，事件到了才执行。"},
        )
        await _chat(client, skill_id, [{"role": "user", "content": "再问"}, {"role": "ai", "content": "好"}])
        assert "while 轮询" in seen[0]
        assert "事件驱动" in seen[1] and "while 轮询" not in seen[1]
    finally:
        await client.delete(f"/api/skills/{skill_id}")


@pytest.mark.asyncio
async def test_chat_includes_topic_explanations(client, db_session, monkeypatch):
    """TC-CHAT-007: 这块深入讲解过的知识点也进语境（只带本单元的）"""
    skill_id = await _seed(client, db_session, monkeypatch)
    seen = {}

    async def fake_chat(skill_name, skill_notes, explanation, graph_block="", messages=None, level="", topics_context="", focus_text="", ancestors=None):
        seen["topics"] = topics_context
        yield json.dumps({"content": "好", "done": False})
        yield json.dumps({"content": "", "done": True})

    monkeypatch.setattr("app.api.skills.notes_chat_stream", fake_chat)

    try:
        await client.put("/api/ai/cache", json={
            "key": f"topic_v2__{skill_id}__step1__消息循环",
            "value": "消息循环靠 while 轮询，每条消息交给对应处理器。",
        })
        await client.put("/api/ai/cache", json={
            "key": f"topic_v2__{skill_id}__step1__响应解析",
            "value": "响应按 JSON 解析，失败走兜底分支。",
        })
        await client.put("/api/ai/cache", json={
            "key": f"topic_v2__{skill_id}__step2__别的单元",
            "value": "这是别的单元的内容，不该进语境。",
        })
        status, _ = await _chat(client, skill_id, [])
        assert status == 200
        assert "消息循环靠 while 轮询" in seen["topics"]
        assert "响应按 JSON 解析" in seen["topics"]
        assert "别的单元的内容" not in seen["topics"]
    finally:
        await client.delete(f"/api/skills/{skill_id}")


@pytest.mark.asyncio
async def test_chat_without_graph_still_works(client, monkeypatch):
    """TC-CHAT-006: 老计划（`step7`，没有图谱）也能问，块为空串、不炸"""
    skill_id = (await client.post("/api/skills", json={"name": "TC-CHAT 老计划技能"})).json()["id"]
    seen = {}

    async def fake_chat(skill_name, skill_notes, explanation, graph_block="", messages=None, level="", topics_context="", focus_text="", ancestors=None):
        seen["block"] = graph_block
        yield json.dumps({"content": "好", "done": False})
        yield json.dumps({"content": "", "done": True})

    monkeypatch.setattr("app.api.skills.notes_chat_stream", fake_chat)

    try:
        status, text = await _chat(client, skill_id, [], unit_key="step7")
        assert status == 200
        assert seen["block"] == ""
        assert _parse_sse(text)[-1]["done"] is True
    finally:
        await client.delete(f"/api/skills/{skill_id}")


# ─── 服务层：历史映射/截断、开场指令、失败事件 ─────────────────


@pytest.mark.asyncio
async def test_chat_history_mapped_capped_and_opening(monkeypatch):
    """TC-CHAT-005: 历史进 prompt（ai→assistant 映射）、超 _CHAT_HISTORY_LIMIT 只带最近 N 条；
    messages=[] 时补一条开场指令"""
    stub, calls = _stub_client(contents=("好",))
    monkeypatch.setattr(ai_service, "_get_client", lambda: stub)

    history = [{"role": "user" if i % 2 else "ai", "content": f"第{i}条"} for i in range(25)]
    [json.loads(e) async for e in ai_service.notes_chat_stream("React", "备注", EXPLAIN, "", history)]

    sent = calls[0]["messages"]
    assert sent[0]["role"] == "system"
    assert "React（备注）" in sent[0]["content"]          # 技能备注当语境
    assert "【这块已经讲过的内容】" in sent[0]["content"]   # 讲解原文在语境里
    assert "while 轮询" in sent[0]["content"]
    assert "【这块的知识点】（这个单元还没有图谱）" in sent[0]["content"]
    assert "【用户的掌握要求】（未指定，按熟悉）" in sent[0]["content"]

    kept = sent[1:]
    assert len(kept) == ai_service._CHAT_HISTORY_LIMIT
    assert kept[0]["content"] == "第5条"                   # 只带最近 20 条
    assert kept[0]["role"] == "user"
    assert kept[1]["role"] == "assistant"                  # ai → assistant 映射
    assert kept[-1]["content"] == "第24条"
    assert all("第4条" not in m["content"] for m in kept)

    # 开场：没有历史 → 补一条「用户刚打开」的指令
    [json.loads(e) async for e in ai_service.notes_chat_stream("React", "备注", EXPLAIN, "", [])]
    opening = calls[1]["messages"]
    assert len(opening) == 2
    assert opening[1]["role"] == "user"
    assert "用户刚打开" in opening[1]["content"]


@pytest.mark.asyncio
async def test_chat_without_explanation_still_works(monkeypatch):
    """TC-CHAT-005b: 还没生成讲解 → 语境里明说，不炸"""
    stub, calls = _stub_client(contents=("好",))
    monkeypatch.setattr(ai_service, "_get_client", lambda: stub)
    [json.loads(e) async for e in ai_service.notes_chat_stream("React", "备注", "", "", [])]
    system = calls[0]["messages"][0]["content"]
    assert "还没生成讲解" in system


@pytest.mark.asyncio
async def test_chat_ai_unavailable(monkeypatch):
    """TC-CHAT-007: AI 不可用 → 收尾事件带 error（不编内容、不是 500）"""
    monkeypatch.setattr(ai_service, "_get_client", lambda: None)
    events = [json.loads(e) async for e in ai_service.notes_chat_stream("React", "", EXPLAIN)]
    assert events[-1]["done"] is True
    assert "AI 服务未配置" in events[-1]["error"]
    assert not any(e.get("content") for e in events)


@pytest.mark.asyncio
async def test_chat_midstream_error_keeps_partial(monkeypatch):
    """TC-CHAT-008: 流中途异常 → 已吐的 chunk 保留 + 收尾事件带 error（前端据此保留半截文字）"""
    stub, _ = _stub_client(contents=("前半句",), error_after=RuntimeError("boom"))
    monkeypatch.setattr(ai_service, "_get_client", lambda: stub)

    events = [json.loads(e) async for e in ai_service.notes_chat_stream("React", "", EXPLAIN)]
    assert events[0] == {"content": "前半句", "done": False}
    assert events[-1]["done"] is True
    assert "boom" in events[-1]["error"]


# ─── 主题归类（右侧书签标签）：聚焦问题成 ≤12 字主题 ─────────────


def _stub_plain_client(content: str, calls: list | None = None):
    """非流式假 client：create 直接返回一个带 choices[0].message.content 的对象"""
    async def create(**kwargs):
        if calls is not None:
            calls.append(kwargs)
        msg = types.SimpleNamespace(content=content)
        return types.SimpleNamespace(choices=[types.SimpleNamespace(message=msg)])
    return types.SimpleNamespace(
        chat=types.SimpleNamespace(completions=types.SimpleNamespace(create=create))
    )


@pytest.mark.asyncio
async def test_summarize_topic_strips_quotes(monkeypatch):
    """TC-TOPIC-001: AI 给的主题去掉引号 / 句号"""
    monkeypatch.setattr(ai_service, "_get_client", lambda: _stub_plain_client("「事件循环与微任务」"))
    topic = await ai_service.summarize_question_topic("JS 事件循环和微任务队列有什么关系？")
    assert topic == "事件循环与微任务"


@pytest.mark.asyncio
async def test_summarize_topic_fallback_when_no_client(monkeypatch):
    """TC-TOPIC-002: 无 AI key → 退回截断的问题，不抛错"""
    monkeypatch.setattr(ai_service, "_get_client", lambda: None)
    q = "事件循环到底是怎么调度的呢"
    assert await ai_service.summarize_question_topic(q) == q[:12]


@pytest.mark.asyncio
async def test_topic_endpoint_fallback(client, monkeypatch):
    """TC-TOPIC-003: 主题接口 AI 不可用 → 200 + 截断问题（不 500）"""
    monkeypatch.setattr(ai_service, "_get_client", lambda: None)
    skill_id = (await client.post("/api/skills", json={"name": "TC-TOPIC 临时技能", "notes": "测试用"})).json()["id"]
    q = "事件循环到底是怎么调度的呢"
    r = await client.post(f"/api/skills/{skill_id}/notes/topic", json={"question": q})
    assert r.status_code == 200
    assert r.json()["topic"] == q[:12]


@pytest.mark.asyncio
async def test_summarize_topic_includes_focus_text(monkeypatch):
    """TC-TOPIC-005: 划词便签的主题 prompt 同时带选中原文和用户问题"""
    calls: list[dict] = []
    monkeypatch.setattr(ai_service, "_get_client", lambda: _stub_plain_client("消息循环机制", calls))
    topic = await ai_service.summarize_question_topic(
        "它是怎么转起来的？", focus_text="消息循环靠 while 轮询消息队列",
    )
    assert topic == "消息循环机制"
    user_content = calls[0]["messages"][1]["content"]
    assert "【用户选中的原文】" in user_content
    assert "<focus>消息循环靠 while 轮询消息队列</focus>" in user_content
    assert "<question>它是怎么转起来的？</question>" in user_content


@pytest.mark.asyncio
async def test_summarize_topic_without_focus_keeps_plain_question(monkeypatch):
    """TC-TOPIC-006: 自由提问（无划线原文）仍只发问题，不出现空 focus 块"""
    calls: list[dict] = []
    monkeypatch.setattr(ai_service, "_get_client", lambda: _stub_plain_client("主题", calls))
    await ai_service.summarize_question_topic("它是什么？")
    assert calls[0]["messages"][1]["content"] == "它是什么？"


@pytest.mark.asyncio
async def test_topic_endpoint_passes_focus_text(client, monkeypatch):
    """TC-TOPIC-007: 主题接口把 focus_text 透传到生成端"""
    calls: list[dict] = []
    monkeypatch.setattr(ai_service, "_get_client", lambda: _stub_plain_client("主题", calls))
    skill_id = (await client.post("/api/skills", json={"name": "TC-TOPIC 临时技能", "notes": "测试用"})).json()["id"]
    r = await client.post(
        f"/api/skills/{skill_id}/notes/topic",
        json={"question": "这是怎么做到的？", "focus_text": "消息循环"},
    )
    assert r.status_code == 200 and r.json()["topic"] == "主题"
    assert "<focus>消息循环</focus>" in calls[0]["messages"][1]["content"]


@pytest.mark.asyncio
async def test_chat_focus_text_and_ancestors_in_prompt(monkeypatch):
    """TC-TOPIC-004: 便签带选中原文 + 父便签链时，都进 system prompt"""
    stub, calls = _stub_client(contents=("好",))
    monkeypatch.setattr(ai_service, "_get_client", lambda: stub)
    history = [{"role": "user", "content": "这是什么"}]
    [json.loads(e) async for e in ai_service.notes_chat_stream(
        "React", "", EXPLAIN, "", history, "", "",
        focus_text="消息循环", ancestors=["问：A / 答：B"],
    )]
    sys = calls[0]["messages"][0]["content"]
    assert "<focus>消息循环</focus>" in sys
    assert "这条便签一路问下来的经过" in sys
    assert "问：A / 答：B" in sys


@pytest.mark.asyncio
async def test_annotations_roundtrip(client):
    """TC-ANN-001: 便签树按单元整棵存取，空单元返回 []，别的单元互不串"""
    skill_id = (await client.post("/api/skills", json={"name": "TC-ANN 临时技能", "notes": "测试用"})).json()["id"]
    items = [
        {"id": "a1", "parentId": None, "anchor": {"contentKey": "k", "text": "选中", "start": 3, "end": 5},
         "title": "主题", "messages": [{"role": "user", "content": "问"}], "createdAt": 1},
    ]
    r0 = await client.get(f"/api/skills/{skill_id}/annotations", params={"unit_key": "1,2"})
    assert r0.status_code == 200 and r0.json()["items"] == []
    r1 = await client.put(f"/api/skills/{skill_id}/annotations", json={"unit_key": "1,2", "items": items})
    assert r1.status_code == 200 and r1.json()["items"] == items
    r2 = await client.get(f"/api/skills/{skill_id}/annotations", params={"unit_key": "1,2"})
    assert r2.json()["items"] == items
    r3 = await client.get(f"/api/skills/{skill_id}/annotations", params={"unit_key": "3"})
    assert r3.json()["items"] == []
