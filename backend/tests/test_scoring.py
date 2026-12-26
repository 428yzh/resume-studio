"""TC-SCORE 系列：分数落回图谱节点（2026-11-02「主题 × 覆盖」）

规则：
- **只有第二层主题（图谱顶层节点）出分**；分 = 该节点直接证据的平均
  （选择题 0/100，问答题取 AI 的 0-100，费曼取主题分）
- 第三层子点只带 `covered` 覆盖标记，不打分；更深的节点不参与
- 没测过的主题是「未测」（None），不是 0
- 跨来源取优先级最高的（费曼 > 刷题 > 笔记），**不平均**
"""
import json

import pytest

from app.services.scoring import compute_scores

# 三层小树：1 有两条子链，2 是叶子
TREE = [
    {
        "id": "1",
        "title": "模型",
        "children": [
            {
                "id": "1.1",
                "title": "如何调用模型",
                "children": [
                    {"id": "1.1.1", "title": "流式调用", "children": []},
                    {"id": "1.1.2", "title": "工具调用", "children": []},
                ],
            },
            {"id": "1.2", "title": "提示词模板", "children": []},
        ],
    },
    {"id": "2", "title": "输出解析器", "children": []},
]


def _row(score=None, answered=0, own=0, coverage=None, covered=None, source=None, source_count=0):
    return {
        "score": score, "source": source, "source_count": source_count,
        "answered": answered, "own": own, "coverage": coverage, "covered": covered,
    }


def test_topic_score_is_answer_average():
    """TC-SCORE-001: 顶层主题的分 = 它答过的题的平均（2 对 1 错 → 67）"""
    scores = compute_scores(TREE, {"2": {"quiz": [100, 100, 0]}})
    assert scores["2"] == _row(score=67, answered=3, own=3, source="quiz", source_count=3)


def test_design_mockup_average():
    """TC-SCORE-002: 设计图的算例 —— 六个顶层块（30/70/90/15/40/20）的平均 = 44"""
    six = [30, 70, 90, 15, 40, 20]
    nodes = [
        {"id": str(i + 1), "title": f"块{i + 1}", "children": [
            {"id": f"{i + 1}.1", "title": "子", "children": []}
        ]}
        for i in range(6)
    ]
    scores = compute_scores(nodes, {str(i + 1): {"quiz": [s]} for i, s in enumerate(six)})
    assert [scores[str(i + 1)]["score"] for i in range(6)] == six
    assert round(sum(six) / 6) == 44


def test_untested_topic_is_not_zero():
    """TC-SCORE-003: 没测过的主题是 None（前端画虚线），不是 0 分"""
    scores = compute_scores(TREE, {"1": {"quiz": [80]}})
    assert scores["1"]["score"] == 80
    assert scores["1.1"] == _row(covered=False)  # 子点只看覆盖，不看分
    assert scores["2"]["score"] is None


def test_only_top_level_topics_score():
    """TC-SCORE-004: 第三层/更深节点的证据不出分；无子点主题自己就是叶子"""
    scores = compute_scores(TREE, {
        "1.1.1": {"quiz": [100]},
        "1.2": {"quiz": [30]},
    })
    assert scores["1"]["score"] is None
    assert scores["1.2"]["score"] is None
    assert "1.1.1" not in scores  # 更深的节点根本不在分数表里


def test_all_untested_is_none_not_zero():
    """TC-SCORE-005: 全没测 → 主题与直接子点 score 都是 None"""
    scores = compute_scores(TREE, {})
    for n in TREE:
        assert scores[n["id"]]["score"] is None
        for k in n.get("children") or []:
            assert scores[k["id"]]["score"] is None
    assert "1.1.1" not in scores


def test_coverage_flags_direct_children():
    """TC-SCORE-006: covered 只标直接子点；主题的 coverage = 讲到子点 / 全部子点"""
    scores = compute_scores(TREE, {}, {"1.1"})
    assert scores["1"]["coverage"] == 0.5
    assert scores["1.1"]["covered"] is True
    assert scores["1.2"]["covered"] is False
    assert scores["2"]["coverage"] is None  # 无子点按 100% 算，不拖分


def test_deeper_source_wins_not_averaged():
    """TC-SCORE-011: 跨来源取最深那条，不平均

    选择题 90 分 + 费曼讲不出来（L1 = 16）平均成 53 的话，「能选对但讲不出」
    这个洞就被抹平了 —— 而这正是最该被看见的信号。费曼最能证伪，优先取它。
    """
    scores = compute_scores(TREE, {"1": {"quiz": [90], "feynman": [16]}})
    assert scores["1"] == _row(score=16, answered=2, own=2, coverage=0.0, source="feynman", source_count=1)
    # 同一来源内才平均
    scores = compute_scores(TREE, {"1": {"feynman": [16, 32]}})
    assert scores["1"]["score"] == 24
    # 2026-11-12：notes 已从 SOURCE_PRIORITY 移除（前端按笔记字数打分的逻辑已删），
    # 只剩 notes 证据时不出分
    scores = compute_scores(TREE, {"1": {"notes": [40]}})
    assert scores["1"]["score"] is None


# ── 端点层：出题挂节点 → 答题 → 图谱带分 ──────────────────────

GRAPH = [
    {
        "id": "1",
        "title": "循环驱动",
        "children": [
            {"id": "1.1", "title": "消息循环", "children": []},
            {"id": "1.2", "title": "退出条件", "children": []},
        ],
    },
    {"id": "2", "title": "别的块", "children": []},
]


async def _seed_skill(client, monkeypatch, *, graph=GRAPH):
    skill_id = (await client.post("/api/skills", json={"name": "TC-SCORE 临时技能", "notes": "测试用"})).json()["id"]

    async def fake_graph(name, notes=""):
        return {"nodes": graph, "degraded": False, "issues": []}

    monkeypatch.setattr("app.api.skills.generate_knowledge_graph", fake_graph)
    await client.post(f"/api/skills/{skill_id}/graph")
    return skill_id


def _fake_questions(*node_ids):
    """造一批带 node_id 的题：给定 node_ids 逐题挂上去（空串 = 没挂）"""
    async def fake(mode, skill_names, jd_context="", counts=None, block_context=""):
        fake.block_context = block_context
        return [
            {
                "type": "single_choice",
                "question_text": f"题 {i}",
                "options": [{"key": "A", "text": "对"}, {"key": "B", "text": "错"}],
                "correct_answer": "A",
                "node_id": nid,
            }
            for i, nid in enumerate(node_ids)
        ]
    return fake


@pytest.mark.asyncio
async def test_generate_carries_block_and_node_id(client, monkeypatch):
    """TC-SCORE-007: 报单元块 → 块（带 id）进 prompt，AI 标的 node_id 落库；编的 id 清空

    AI 编的 id 落库后，分数会挂到一个不存在的节点上，界面上就永远少一块、还查不出原因。
    """
    skill_id = await _seed_skill(client, monkeypatch)
    fake = _fake_questions("1.1", "9.9", "")
    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", fake)
    try:
        resp = await client.post("/api/questions/generate", json={
            "mode": "practice", "skill_id": skill_id, "node_ids": ["1"],
            "counts": {"single_choice": 3, "multi_choice": 0, "essay": 0},
        })
        assert resp.status_code == 200
        qs = resp.json()
        assert [q["node_id"] for q in qs] == ["1.1", "", ""]
        # 块进 prompt：1 的子树都在，别的块（2）不在
        assert "1.1  消息循环" in fake.block_context
        assert "1.2  退出条件" in fake.block_context
        assert "别的块" not in fake.block_context
    finally:
        await client.delete(f"/api/skills/{skill_id}")


@pytest.mark.asyncio
async def test_quiz_answers_no_longer_score_graph(client, monkeypatch):
    """TC-SCORE-008: 答题**不再**进图谱分（2026-11-12 出题入口全部下线）

    历史答题数据还在库里，但图谱只认费曼证据 —— 否则两个月前答的题会冒充「现在会不会」。
    """
    skill_id = await _seed_skill(client, monkeypatch)
    fake = _fake_questions("1", "1")
    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", fake)
    try:
        qs = (await client.post("/api/questions/generate", json={
            "mode": "practice", "skill_id": skill_id, "node_ids": ["1"],
            "counts": {"single_choice": 2, "multi_choice": 0, "essay": 0},
        })).json()
        qids = [q["id"] for q in qs]
        sid = (await client.post("/api/quiz/sessions", json={"mode": "practice", "question_ids": qids})).json()["id"]
        await client.post(f"/api/quiz/sessions/{sid}/submit", json={"answers": {str(qids[0]): "A", str(qids[1]): "B"}})

        graph = (await client.get(f"/api/skills/{skill_id}/graph")).json()
        s = graph["scores"]
        assert s["1"]["score"] is None          # 答过题也不出分
        assert s["1"]["answered"] == 0          # 证据条数为 0
        assert s["1.1"] == _row(covered=False)

        # 按技能筛题仍然可用（技能面板的关联题目列表）
        by_skill = (await client.get(f"/api/questions?skill_id={skill_id}")).json()
        assert sorted(q["id"] for q in by_skill) == sorted(qids)
    finally:
        await client.delete(f"/api/skills/{skill_id}")


@pytest.mark.asyncio
async def test_plain_quiz_does_not_score(client, monkeypatch):
    """TC-SCORE-009: 普通刷题不带节点 → node_id 空，图谱分数表里没有它"""
    skill_id = await _seed_skill(client, monkeypatch)
    fake = _fake_questions("")
    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", fake)
    try:
        qs = (await client.post("/api/questions/generate", json={
            "mode": "practice", "skill_id": skill_id,
            "counts": {"single_choice": 1, "multi_choice": 0, "essay": 0},
        })).json()
        assert qs[0]["node_id"] == ""
        sid = (await client.post("/api/quiz/sessions", json={"mode": "practice", "question_ids": [qs[0]["id"]]})).json()["id"]
        await client.post(f"/api/quiz/sessions/{sid}/submit", json={"answers": {str(qs[0]["id"]): "A"}})

        graph = (await client.get(f"/api/skills/{skill_id}/graph")).json()
        assert all(v["score"] is None for v in graph["scores"].values())
    finally:
        await client.delete(f"/api/skills/{skill_id}")


@pytest.mark.asyncio
async def test_node_ids_without_graph_does_not_crash(client, monkeypatch):
    """TC-SCORE-010: 技能还没生成图谱却报了 node_ids → 块为空，照常出题（对手输 URL / 老前端）"""
    skill_id = (await client.post("/api/skills", json={"name": "TC-SCORE 无图谱", "notes": "测试用"})).json()["id"]
    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", _fake_questions("1.1"))
    try:
        resp = await client.post("/api/questions/generate", json={
            "mode": "practice", "skill_id": skill_id, "node_ids": ["1"],
            "counts": {"single_choice": 1, "multi_choice": 0, "essay": 0},
        })
        assert resp.status_code == 200
        assert resp.json()[0]["node_id"] == ""      # 没有图谱就没有合法 id，编的清空
    finally:
        await client.delete(f"/api/skills/{skill_id}")


@pytest.mark.asyncio
async def test_graph_summary_counts_coverage_units(client, monkeypatch):
    """TC-SCORE-012: 列表接口带卡片摘要（设计 4.1）

    2026-11-12 口径：`total` = **已自测**子点数（没自测就不进分母），
    `total_all` = 图谱全部子点数；答题不再出分（`score` 恒 None）。
    单元数来自学习计划；没图谱 → 摘要 None（卡片显示「未生成图谱」）。
    """
    skill_id = await _seed_skill(client, monkeypatch)

    async def fake_plan(name, required_level, prior, graph):
        return {"required_level": required_level, "steps": [
            {"step": 1, "title": "单元1", "node_ids": ["1"]},
            {"step": 2, "title": "单元2", "node_ids": ["2"]},
        ]}

    monkeypatch.setattr("app.api.skills.generate_learning_plan", fake_plan)
    try:
        await client.post(f"/api/skills/{skill_id}/learning-plan", json={"required_level": "熟悉"})

        me = next(s for s in (await client.get("/api/skills")).json() if s["id"] == skill_id)
        g = me["graph_summary"]
        assert g["tested"] == 0            # 没跑费曼
        assert g["mastered"] == 0
        assert g["total"] == 0             # 还没自测 → 分母 0
        assert g["total_all"] == 3         # 1.1 / 1.2 + 无子点的 2
        assert g["depth"] == 2
        assert g["score"] is None          # 答题不再出分
        assert g["lowest"] is None
        assert g["units"] == 2
        # 第一个单元没掌握 → 首页「继续学习」指向它
        assert g["next_unit"] == {"step": 1, "title": "单元1"}
        assert g["done_units"] == []

        # PUT 也要带摘要：store 拿响应整对象替换，摘要丢了卡片就瞎了
        updated = (await client.put(f"/api/skills/{skill_id}", json={"notes": "改备注"})).json()
        assert updated["graph_summary"]["total_all"] == 3

        plain = (await client.post("/api/skills", json={"name": "TC-SCORE 无图谱摘要"})).json()
        try:
            assert plain["graph_summary"] is None
        finally:
            await client.delete(f"/api/skills/{plain['id']}")
    finally:
        await client.delete(f"/api/skills/{skill_id}")


@pytest.mark.asyncio
async def test_next_unit_advances_after_any_leaf_marked(client, monkeypatch):
    """单元所有子点只要被「听过 / 能讲清」就算接触过，继续学习应指向下一单元。"""
    skill_id = await _seed_skill(client, monkeypatch)

    async def fake_plan(name, required_level, prior, graph):
        return {"required_level": required_level, "steps": [
            {"step": 1, "title": "单元1", "node_ids": ["1"]},
            {"step": 2, "title": "单元2", "node_ids": ["2"]},
        ]}

    monkeypatch.setattr("app.api.skills.generate_learning_plan", fake_plan)
    try:
        await client.post(f"/api/skills/{skill_id}/learning-plan", json={"required_level": "熟悉"})
        assert (await client.put(
            f"/api/skills/{skill_id}/self-assessment",
            json={"ratings": {"1.1": 1, "1.2": 1}},
        )).status_code == 200

        g = next(s for s in (await client.get("/api/skills")).json() if s["id"] == skill_id)["graph_summary"]
        assert g["next_unit"] == {"step": 2, "title": "单元2"}
        assert g["done_units"] == [1]
    finally:
        await client.delete(f"/api/skills/{skill_id}")


@pytest.mark.asyncio
async def test_summary_mastered_counts_self_assessment(client, monkeypatch):
    """TC-SCORE-015: 分母按**已自测**算；自评「能讲清」计入 mastered，不计入 tested

    没自测的子点既不进分子也不进分母 —— 否则新图谱永远显示 0/21，看起来像坏了。
    """
    skill_id = await _seed_skill(client, monkeypatch)
    try:
        assert (await client.put(
            f"/api/skills/{skill_id}/self-assessment",
            json={"ratings": {"1.1": 2, "1.2": 1}},
        )).status_code == 200

        g = next(s for s in (await client.get("/api/skills")).json() if s["id"] == skill_id)["graph_summary"]
        assert g["mastered"] == 1      # 只有 1.1「能讲清」算已掌握
        assert g["tested"] == 0        # 自评不是客观证据
        assert g["total"] == 2         # 自测过 1.1 / 1.2；1.3 和主题 2 没自测，不进分母
        assert g["total_all"] == 3
        assert g["score"] is None      # 自评不出分
    finally:
        await client.delete(f"/api/skills/{skill_id}")


@pytest.mark.asyncio
async def test_essay_grading_failure_stores_null_not_zero(client, monkeypatch):
    """TC-SCORE-013: 交卷时 AI 评分挂掉 → ai_score 存 null（未测≠0），不是 0 分

    存 0 会让「AI 没评到」冒充「AI 评了 0 分」：结果页显红、图谱分被拉低，全查不出原因。
    """

    async def fake_essay(mode, skill_names, jd_context="", counts=None, block_context=""):
        return [{
            "type": "essay",
            "question_text": "讲讲浏览器事件循环",
            "options": [],
            "correct_answer": "评分要点：宏任务 / 微任务 / 渲染时机",
            "node_id": "",
        }]

    async def boom(*a, **kw):
        raise RuntimeError("DeepSeek 不可用")

    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", fake_essay)
    monkeypatch.setattr("app.api.quiz.grade_essay_answer", boom)

    qs = (await client.post("/api/questions/generate", json={
        "mode": "practice", "counts": {"single_choice": 0, "multi_choice": 0, "essay": 1},
    })).json()
    qid = qs[0]["id"]
    sid = (await client.post("/api/quiz/sessions", json={"mode": "practice", "question_ids": [qid]})).json()["id"]
    resp = await client.post(f"/api/quiz/sessions/{sid}/submit", json={"answers": {str(qid): "我的回答"}})
    assert resp.status_code == 200

    ans = (await client.get(f"/api/quiz/sessions/{sid}")).json()["answers"][0]
    assert ans["is_correct"] is None
    assert ans["ai_score"] is None  # 曾存 0
    assert ans["ai_feedback"] == "AI 评分暂不可用"


@pytest.mark.asyncio
async def test_multi_choice_grading_tolerates_spaces(client, monkeypatch):
    """TC-SCORE-014: 多选题 AI 写成 "A, C"（带空格）→ 用户 "C,A" 仍判对

    判分是集合比对，prompt 约束不住生成端时（曾连 multi_choice 的返回示例都没有）空格会
    让正确答案判错 —— 必须按选项字母归一化后再比。
    """

    async def fake_multi(mode, skill_names, jd_context="", counts=None, block_context=""):
        return [{
            "type": "multi_choice",
            "question_text": "选出所有正确项",
            "options": [{"key": "A", "text": "a"}, {"key": "B", "text": "b"}, {"key": "C", "text": "c"}, {"key": "D", "text": "d"}],
            "correct_answer": "A, C",  # AI 没守「无空格」格式约束
            "node_id": "",
        }]

    monkeypatch.setattr("app.api.quiz.generate_quiz_questions", fake_multi)

    qs = (await client.post("/api/questions/generate", json={
        "mode": "practice", "counts": {"single_choice": 0, "multi_choice": 1, "essay": 0},
    })).json()
    qid = qs[0]["id"]
    sid = (await client.post("/api/quiz/sessions", json={"mode": "practice", "question_ids": [qid]})).json()["id"]
    await client.post(f"/api/quiz/sessions/{sid}/submit", json={"answers": {str(qid): "C,A"}})

    ans = (await client.get(f"/api/quiz/sessions/{sid}")).json()["answers"][0]
    assert ans["is_correct"] is True
