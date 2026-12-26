"""费曼学习房间 测试（2026-11-02「主题 × 覆盖」）

TC-FEYN 系列：五维证据 / 稳定值棘轮 / 主题分公式 / 覆盖清单 / 动作选择 / SSE / PPT 报告
只有第二层主题（图谱顶层节点）出分；第三层子点只标覆盖，不打分。
"""
import json

import pytest

from app.services import feynman as feynman_service
from app.services import rubric


# ─── 纯逻辑：四档 ─────────────────────────────────────
def test_band_of_only_accepts_four_bands():
    assert rubric.band_of(0) == 0.0
    assert rubric.band_of(0.3) == 0.3
    assert rubric.band_of("0.6") == 0.6
    assert rubric.band_of(0.9) == 0.9
    assert rubric.band_of(0.5) is None
    assert rubric.band_of(1.0) is None
    assert rubric.band_of(True) is None
    assert rubric.band_of("nonsense") is None


# ─── 纯逻辑：诊断输出清洗（证据必须是本轮原话）─────────────
def _dim(key, score, evidence, **over):
    return {
        "dimension": key,
        "score": score,
        "evidence": [evidence],
        "judge_reason": "理由",
        "missing": [],
        "follow_up": [],
        "confidence": "high",
        **over,
    }


def test_sanitize_requires_grounded_evidence():
    text = "我认为依赖数组决定什么时候重跑，但没说清理函数。"
    raw = {
        "dimensions": [
            _dim("accuracy", 0.6, "依赖数组决定什么时候重跑"),
            _dim("causality", 0.6, "这句话不在原文里"),
            _dim("boundary", 0.5, "没说清理函数"),  # 0.5 不是合法档位
        ],
        "term_issues": [{"term": "依赖数组", "layers": ["是什么", "什么时候重跑"], "reason": "关键因果"}],
        "node_id": "9.9",
    }
    updates, terms, node, degraded = rubric.sanitize_diagnosis(raw, {"1", "2"}, text)
    assert [u["dimension"] for u in updates] == ["accuracy"]
    assert updates[0]["evidence"] == ["依赖数组决定什么时候重跑"]
    assert updates[0]["node_id"] is None  # 编的 node 被清掉
    assert terms[0]["term"] == "依赖数组"
    assert node is None
    assert degraded is False


def test_sanitize_force_node_and_max_three():
    text = "讲了准确，也讲了简化，也讲了因果，也讲了边界，也讲了迁移。"
    raw = {
        "dimensions": [
            _dim("accuracy", 0.6, "讲了准确"),
            _dim("simplification", 0.6, "也讲了简化"),
            _dim("causality", 0.6, "也讲了因果"),
            _dim("boundary", 0.6, "也讲了边界"),
            _dim("transfer", 0.6, "也讲了迁移"),
        ]
    }
    updates, _, node, _ = rubric.sanitize_diagnosis(raw, {"1"}, text, force_node="1")
    assert len(updates) == 3
    assert node == "1"
    assert all(u["node_id"] == "1" for u in updates)


def test_sanitize_degraded():
    updates, terms, node, degraded = rubric.sanitize_diagnosis({"degraded": True}, set(), "", None)
    assert updates == [] and terms == [] and node is None and degraded is True


def test_sanitize_coverage_only_direct_children_with_grounded_quotes():
    text = "我讲了子点一，也提了子点二。"
    raw = {
        "covered_children": [
            {"node_id": "1.1", "evidence": ["我讲了子点一"]},
            {"node_id": "1.2", "evidence": ["这句不在原文"]},
            {"node_id": "9.9", "evidence": ["也提了子点二"]},  # 不在清单里
        ]
    }
    assert rubric.sanitize_coverage(raw, {"1.1", "1.2"}, text) == [
        {"node_id": "1.1", "evidence": ["我讲了子点一"]},
    ]


def test_sanitize_mentions_only_direct_children_with_grounded_quotes():
    text = "我讲了子点一，也提了子点二。"
    raw = {
        "mentioned_children": [
            {"node_id": "1.2", "evidence": ["也提了子点二"]},
            {"node_id": "1.1", "evidence": ["这句不在原文"]},
            {"node_id": "9.9", "evidence": ["我讲了子点一"]},  # 不在清单里
        ]
    }
    assert rubric.sanitize_mentions(raw, {"1.1", "1.2"}, text) == [
        {"node_id": "1.2", "evidence": ["也提了子点二"]},
    ]
    # 空 / 缺字段一律空列表，不炸
    assert rubric.sanitize_mentions({}, {"1.1"}, text) == []
    assert rubric.sanitize_mentions(None, {"1.1"}, text) == []


# ─── 纯逻辑：稳定值棘轮（升级立即、降级挂起一次）──────────
def _rows(*scores):
    return [{"score": s} for s in scores]


def test_sanitize_off_topic_requires_room_topic_and_quote():
    """跑题只认房间里的其他主题 + 本轮原话；指向所选主题 / 编的 id / 没证据都不算。"""
    text = "我接下来讲生成与评估：回答要带引用，引用率看句子能不能对上检索块。"
    raw = {"off_topic": {"node_id": "2", "evidence": ["我接下来讲生成与评估"]}}
    assert rubric.sanitize_off_topic(raw, {"2"}, "1", text) == {
        "node_id": "2", "evidence": ["我接下来讲生成与评估"],
    }
    assert rubric.sanitize_off_topic(
        {"off_topic": {"node_id": "1", "evidence": ["我接下来讲生成与评估"]}}, {"2"}, "1", text
    ) is None
    assert rubric.sanitize_off_topic(
        {"off_topic": {"node_id": "9", "evidence": ["我接下来讲生成与评估"]}}, {"2"}, "1", text
    ) is None
    assert rubric.sanitize_off_topic(
        {"off_topic": {"node_id": "2", "evidence": ["这句不在原文"]}}, {"2"}, "1", text
    ) is None
    assert rubric.sanitize_off_topic({}, {"2"}, "1", text) is None


def test_stable_score_upgrades_immediately_downgrades_after_two():
    assert rubric.stable_score(_rows(0.6)) == 0.6
    assert rubric.stable_score(_rows(0.6, 0.9)) == 0.9  # 升级立即
    assert rubric.stable_score(_rows(0.9, 0.3)) == 0.9  # 第一次降级只挂起
    assert rubric.stable_score(_rows(0.9, 0.3, 0.3)) == 0.3  # 保级回答仍是 0.3，落 0.3
    assert rubric.stable_score(_rows(0.9, 0.3, 0.6)) == 0.6  # 保级回答回到 0.6，落 0.6
    assert rubric.stable_score(_rows(0.9, 0.3, 0.9)) == 0.9  # 回到稳定值，取消挂起
    assert rubric.stable_score(_rows(0.6, 0.9, 0.9)) == 0.9


def test_stable_scores_unupdated_dimension_keeps_pending_downgrade():
    """本轮没更新某一维，不算「断了」—— 挂起的降级继续保留"""
    by_dim = {
        "accuracy": _rows(0.9, 0.3),
        "causality": _rows(0.6),  # 中间没有 accuracy 的证据，不影响它的挂起
        "boundary": _rows(0.9, 0.3, 0.3),
    }
    stable = rubric.stable_scores(by_dim)
    assert stable["accuracy"] == 0.9
    assert stable["causality"] == 0.6
    assert stable["boundary"] == 0.3


# ─── 纯逻辑：主题分 = 准确性档位 × 覆盖率 − 其余四维扣分 ────
def test_node_state_degradation_default_and_completeness():
    # 无术语简化是劣化指标：没有证据按 0.9 计，不挡出分
    four = {k: _rows(0.9) for k in rubric.DIMENSION_KEYS if k != "simplification"}
    state = rubric.node_state(four)
    assert state["score"] == 90 and state["complete"] is True
    assert state["dimensions"]["simplification"] is None
    assert state["effective"]["simplification"] == 0.9

    # 其余维度缺一个就不出分
    partial = {k: _rows(0.9) for k in ("accuracy", "causality", "boundary")}
    state = rubric.node_state(partial)
    assert state["score"] is None and state["complete"] is False

    # 只有准确性硬错误不再提前出分
    hard = {"accuracy": _rows(0.3), "causality": _rows(0.9)}
    state = rubric.node_state(hard)
    assert state["score"] is None and state["hard_error"] is True
    assert state["complete"] is False


def test_node_state_formula_coverage_and_deduction():
    dims = {
        "accuracy": _rows(0.9),
        "simplification": _rows(0.6),  # 扣 4
        "causality": _rows(0.9),
        "boundary": _rows(0.9),
        "transfer": _rows(0.6),  # 扣 4
    }
    assert rubric.node_state(dims)["score"] == 82  # 90 − 8
    assert rubric.node_state(dims, 1.0)["score"] == 82
    # 覆盖率乘数下限 0.75：82 × 0.75 = 61.5 → 62
    assert rubric.node_state(dims, 0.5)["score"] == 62
    assert rubric.node_state(dims, 0.0)["score"] == 62

    # 其余四维扣分总和最多 10 分
    low = {
        "accuracy": _rows(0.9),
        "simplification": _rows(0.0),
        "causality": _rows(0.0),
        "boundary": _rows(0.0),
        "transfer": _rows(0.0),
    }
    assert rubric.node_state(low)["score"] == 80


def test_coverage_ratio():
    assert rubric.coverage_ratio([], {"1.1"}) is None  # 无子点 = 100%
    assert rubric.coverage_ratio(["1.1", "1.2"], {"1.1"}) == 0.5
    assert rubric.coverage_ratio(["1.1", "1.2"], set()) == 0.0


def test_accuracy_problem_note_is_topic_summary():
    assert rubric.accuracy_problem_note(0.9, None, "xlsx 与 HTML 的区别") is None
    assert rubric.accuracy_problem_note(0.6, None, "xlsx 与 HTML 标签结构的区别") == (
        "xlsx 与 HTML 标签结构的区别"
    )
    assert rubric.accuracy_problem_note(0.3, 0.9, "", "把 RAG 说成模型微调") == (
        "把 RAG 说成模型微调"
    )
    # 没有 summary 也没有缺口说明就不建项：只剩标签没有信息量
    assert rubric.accuracy_problem_note(0.6, None) is None


# ─── 纯逻辑：术语队列（FIFO，每轮只问队首）──────────────
def test_sanitize_resolved_terms_only_queue_and_grounded():
    pending = [{"term": "依赖数组", "node_id": "1", "asked": 0}]
    text = "deps 数组决定什么时候重新执行"
    raw = {"resolved_terms": [
        {"term": "依赖数组", "evidence": ["deps 数组决定什么时候重新执行"]},
        {"term": "闭包", "evidence": ["deps 数组决定什么时候重新执行"]},  # 不在队列里
        {"term": "useEffect", "evidence": ["这句不在原文"]},  # 证据不是原话
        "依赖数组",  # 没有证据的裸字符串不算
    ]}
    assert rubric.sanitize_resolved_terms(raw, pending, text) == ["依赖数组"]
    assert rubric.sanitize_resolved_terms({}, pending, text) == []


def test_merge_pending_terms_fifo_resolve_cap_and_max_asks():
    pending = [
        {"term": "A", "node_id": "1", "asked": 0},
        {"term": "B", "node_id": "1", "asked": 0},
    ]
    merged = rubric.merge_pending_terms(pending, ["A"], ["C"], node_id="1")
    assert [t["term"] for t in merged] == ["B", "C"]  # 讲清的出队，新的上队尾
    assert merged[1]["asked"] == 0
    # 同一个术语最多问两次，问不动就放掉，不把房间卡死
    exhausted = [{"term": "B", "node_id": "1", "asked": rubric.PENDING_TERM_MAX_ASKS}]
    assert rubric.merge_pending_terms(exhausted, [], []) == []
    # 队列有上限，新术语不无限堆积
    many = [{"term": f"T{i}", "node_id": "1", "asked": 0} for i in range(8)]
    assert len(rubric.merge_pending_terms(many, [], [])) == rubric.PENDING_TERMS_LIMIT


# ─── 纯逻辑：动作选择 ─────────────────────────────────
def test_select_action_pending_queue_triggers_term_decompress():
    stable = {"accuracy": 0.9, "simplification": 0.6, "causality": 0.6, "boundary": 0.6}
    pending = [{"term": "依赖数组", "node_id": "1", "asked": 0}]
    # 队列里还有没讲清的术语，即使这一轮没新术语也要继续解压
    assert rubric.select_action(stable, [], ["socratic"], pending) == (
        "term_decompress", "simplification",
    )
    # 上一轮刚解压过 → 换追问（有张有弛）
    assert rubric.select_action(stable, [], ["term_decompress"], pending) == (
        "socratic", "transfer",
    )


def test_select_action_hard_error_then_term_then_socratic():
    stable = {"accuracy": 0.3, "simplification": 0.3, "causality": 0.6}
    assert rubric.select_action(stable, [], []) == ("fact_check", "accuracy")

    # 连续两次事实核验后不再问第三次；术语有问题 → 解压
    terms = [{"term": "依赖数组", "layers": [], "reason": ""}]
    assert rubric.select_action(stable, terms, ["fact_check", "fact_check"]) == (
        "term_decompress", "simplification",
    )

    # 准确性不再硬错误、刚做过术语解压 → 回到苏格拉底追问，追最低维
    no_hard = {"simplification": 0.3, "causality": 0.6}
    assert rubric.select_action(no_hard, terms, ["term_decompress"]) == (
        "socratic", "simplification",
    )
    # 准确性仍然 ≤0.3 时，中间做过解压也要再核验一次（连续计数被解压打断）
    assert rubric.select_action(stable, terms, ["fact_check", "term_decompress"]) == (
        "fact_check", "accuracy",
    )


def test_select_action_socratic_priority():
    # 1. 有维度低于 0.6 → 先追最低的那一维
    stable = {"accuracy": 0.9, "causality": 0.6, "boundary": 0.3}
    assert rubric.select_action(stable, [], ["socratic"]) == ("socratic", "boundary")

    # 2. 都不低于 0.6 → 先补没测过的非劣化维度，不在一维上越讲越深
    even = {"accuracy": 0.9, "causality": 0.6, "boundary": 0.9}
    assert rubric.select_action(even, [], ["socratic"]) == ("socratic", "transfer")

    # 无术语简化缺失不算缺口；它真有低分时才会被追
    with_simpl = {key: 0.9 for key in rubric.DIMENSION_KEYS}
    with_simpl["simplification"] = 0.6
    assert rubric.select_action(with_simpl, [], ["socratic"]) == ("socratic", "simplification")

    # 3. 五维都有分 → 取最低
    full = {key: 0.9 for key in rubric.DIMENSION_KEYS}
    full["transfer"] = 0.6
    assert rubric.select_action(full, [], ["socratic"]) == ("socratic", "transfer")

    # 4. 一维都没有 → 第一个没测的维度
    assert rubric.select_action({}, [], []) == ("socratic", "accuracy")


def test_select_action_downgrade_gets_follow_up_even_at_06():
    # 0.9 → 0.6 的降级即使没跌破 0.6，也先追这一维；否则会被「补没测维度」抢走
    even = {"accuracy": 0.6, "causality": 0.9, "boundary": 0.9}
    assert rubric.select_action(even, [], ["socratic"]) == ("socratic", "transfer")
    assert rubric.select_action(even, [], ["socratic"], regressed=["accuracy"]) == (
        "socratic", "accuracy",
    )
    # 多个降级时追最低的那个
    multi = {"accuracy": 0.6, "causality": 0.3, "boundary": 0.9}
    assert rubric.select_action(
        multi, [], ["socratic"], regressed=["accuracy", "causality"]
    ) == ("socratic", "causality")
    # 硬错误仍然先事实核验
    hard = {"accuracy": 0.3, "causality": 0.9}
    assert rubric.select_action(hard, [], [], regressed=["accuracy"]) == (
        "fact_check", "accuracy",
    )


def test_sanitize_keeps_child_node_when_item_names_it():
    text = "向量召回讲错了"
    raw = {"dimensions": [_dim("accuracy", 0.3, text, node_id="1.2")]}
    updates, _, _, _ = rubric.sanitize_diagnosis(raw, {"1", "1.2"}, text, force_node="1")
    assert updates[0]["node_id"] == "1.2"

    # 编的 node 退回 force_node（本轮所选主题）
    raw = {"dimensions": [_dim("accuracy", 0.3, text, node_id="9.9")]}
    updates, _, _, _ = rubric.sanitize_diagnosis(raw, {"1", "1.2"}, text, force_node="1")
    assert updates[0]["node_id"] == "1"


def test_update_lines_only_quotes_focus_follow_up():
    updates = [
        {"dimension": "accuracy", "score": 0.9, "evidence": ["原话 A"], "missing": [],
         "follow_up": ["准确性的参考问题"]},
        {"dimension": "causality", "score": 0.6, "evidence": ["原话 B"], "missing": ["因果链"],
         "follow_up": ["因果结构的参考问题"]},
    ]
    text = feynman_service._update_lines(updates, "causality")
    assert "因果结构的参考问题" in text
    assert "准确性的参考问题" not in text
    assert "参考追问（可改写，不必照抄）" in text


def test_coverage_block_only_when_socratic_and_uncovered():
    kids = [{"id": "1.2", "title": "向量召回"}, {"id": "1.3", "title": "重排"}]
    text = feynman_service._coverage_block("socratic", kids)
    assert "1.2 向量召回" in text and "1.3 重排" in text

    # 硬错误 / 术语解压时先处理当轮动作，不转去覆盖
    assert feynman_service._coverage_block("fact_check", kids) == ""
    # 没有未覆盖子点（或五维没齐，API 不会传）→ 不加提示
    assert feynman_service._coverage_block("socratic", []) == ""
    assert feynman_service._coverage_block("socratic", None) == ""


def test_state_summary_ready():
    rows = [{"dimension": k, "score": 0.3} for k in rubric.DIMENSION_KEYS]
    summary = rubric.state_summary(rows)
    # 非劣化维度都有稳定值就 ready，不看分数高低
    assert summary["ready"] is True
    assert summary["dimensions"]["accuracy"] == {
        "stable": 0.3, "latest": 0.3, "count": 1, "effective": 0.3,
    }

    # 无术语简化缺失不挡出分，按 0.9 计
    four = [
        {"dimension": k, "score": 0.9}
        for k in rubric.DIMENSION_KEYS if k != "simplification"
    ]
    summary = rubric.state_summary(four)
    assert summary["ready"] is True
    assert summary["dimensions"]["simplification"]["stable"] is None
    assert summary["dimensions"]["simplification"]["effective"] == 0.9

    weak = rubric.state_summary([{"dimension": "accuracy", "score": 0.3}])
    assert weak["ready"] is False


# ─── 建房辅助：技能图谱 → 选第二层主题 ─────────────────
_POINTS_GRAPH = [
    {"id": "1", "title": "块1", "children": [
        {"id": "1.1", "title": "子1", "children": []},
        {"id": "1.2", "title": "子2", "children": []},
    ]},
    {"id": "2", "title": "块2", "children": []},
]


async def _skill_with_graph(client, monkeypatch) -> int:
    skill_id = (await client.post("/api/skills", json={"name": "TC-FEYN 临时技能", "notes": "测试用"})).json()["id"]

    async def fake_graph(name, notes=""):
        return {"nodes": _POINTS_GRAPH, "degraded": False, "issues": []}

    monkeypatch.setattr("app.api.skills.generate_knowledge_graph", fake_graph)
    resp = await client.post(f"/api/skills/{skill_id}/graph")
    assert resp.status_code == 200, resp.text
    return skill_id


async def _room(client, monkeypatch, node_ids=("1",)) -> dict:
    skill_id = await _skill_with_graph(client, monkeypatch)
    resp = await client.post("/api/feynman/topics", json={
        "skill_id": skill_id, "node_ids": list(node_ids),
    })
    assert resp.status_code == 201, resp.text
    return resp.json()


# ─── 路由：创建 / 列表 / 详情 / 删除 ────────────────────
@pytest.mark.asyncio
async def test_create_topic(client, monkeypatch):
    created = await _room(client, monkeypatch, ["1"])
    assert created["name"] == "TC-FEYN 临时技能·块1"
    assert created["status"] == "learning"
    assert created["skill_id"] > 0
    assert created["evidence"] == []
    assert created["rubric_state"]["ready"] is False
    # 冻结选中的主题 + 直接子点（父 id 空 = 可讲主题）
    assert [(p["id"], p["parent_id"]) for p in created["knowledge_points"]] == [
        ("1", None), ("1.1", "1"), ("1.2", "1"),
    ]


@pytest.mark.asyncio
async def test_create_topic_name_always_prefixes_skill(client, monkeypatch):
    """房间名统一是「技能名·单元名」：客户端传了不带前缀的名字也不采用"""
    skill_id = await _skill_with_graph(client, monkeypatch)
    resp = await client.post("/api/feynman/topics", json={
        "skill_id": skill_id, "node_ids": ["1"], "name": "自定义名字",
    })
    assert resp.status_code == 201, resp.text
    assert resp.json()["name"] == "TC-FEYN 临时技能·块1"


@pytest.mark.asyncio
async def test_create_topic_requires_skill_and_defaults_all_topics(client, monkeypatch):
    assert (await client.post("/api/feynman/topics", json={"name": "闭包"})).status_code == 400

    # 不传 node_ids = 默认覆盖图谱全部顶层主题，房间名用技能名
    skill_id = await _skill_with_graph(client, monkeypatch)
    resp = await client.post("/api/feynman/topics", json={"skill_id": skill_id})
    assert resp.status_code == 201, resp.text
    data = resp.json()
    assert data["name"] == "TC-FEYN 临时技能"
    assert [(p["id"], p["parent_id"]) for p in data["knowledge_points"]] == [
        ("1", None), ("1.1", "1"), ("1.2", "1"), ("2", None),
    ]


@pytest.mark.asyncio
async def test_create_topic_rejects_non_topic_node(client, monkeypatch):
    skill_id = await _skill_with_graph(client, monkeypatch)
    resp = await client.post("/api/feynman/topics", json={"skill_id": skill_id, "node_ids": ["1.1"]})
    assert resp.status_code == 400  # 第三层子点不能当主题


@pytest.mark.asyncio
async def test_list_topics(client, monkeypatch):
    await _room(client, monkeypatch)
    resp = await client.get("/api/feynman/topics")
    assert resp.status_code == 200
    items = resp.json()
    assert len(items) == 1
    assert items[0]["total_messages"] == 0
    assert items[0]["topic_ids"] == ["1"]


@pytest.mark.asyncio
async def test_get_topic_detail(client, monkeypatch):
    created = await _room(client, monkeypatch)
    resp = await client.get(f"/api/feynman/topics/{created['id']}")
    assert resp.status_code == 200
    detail = resp.json()
    assert detail["name"] == "TC-FEYN 临时技能·块1"
    assert detail["messages"] == []
    assert detail["evidence"] == []
    assert set(detail["rubric_state"]["dimensions"]) == set(rubric.DIMENSION_KEYS)


@pytest.mark.asyncio
async def test_get_topic_not_found(client):
    resp = await client.get("/api/feynman/topics/99999")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_delete_topic(client, monkeypatch):
    created = await _room(client, monkeypatch)
    resp = await client.delete(f"/api/feynman/topics/{created['id']}")
    assert resp.status_code == 200
    assert (await client.get(f"/api/feynman/topics/{created['id']}")).status_code == 404


@pytest.mark.asyncio
async def test_rubric_config(client):
    resp = await client.get("/api/feynman/rubric")
    assert resp.status_code == 200
    data = resp.json()
    assert data["version"] == rubric.RUBRIC_VERSION
    assert [d["key"] for d in data["dimensions"]] == list(rubric.DIMENSION_KEYS)
    assert data["dimensions"][0]["bands"][0]["score"] == 0.0


# ─── 路由：发消息 SSE（诊断 → 流式回复）────────────────
async def _send_message(client, topic_id, content, node_id="1"):
    body = {"content": content}
    if node_id is not None:
        body["node_id"] = node_id
    async with client.stream(
        "POST", f"/api/feynman/topics/{topic_id}/message", json=body
    ) as resp:
        text = ""
        async for chunk in resp.aiter_text():
            text += chunk
    return resp.status_code, text


def _parse_sse(text: str) -> list[dict]:
    events = []
    for line in text.splitlines():
        if line.startswith("data: "):
            events.append(json.loads(line[6:]))
    return events


def _fake_diag(dimensions, term_issues=None, node_id=None, degraded=False,
               covered_children=None, mentioned_children=None):
    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        return {
            "dimensions": dimensions,
            "term_issues": term_issues or [],
            "node_id": node_id,
            "degraded": degraded,
            "covered_children": covered_children or [],
            "mentioned_children": mentioned_children or [],
        }
    return fake


def _fake_stream(action_text="房间回应"):
    async def fake(name, messages, action, focus_dimension, updates, term_issues,
                   degraded=False, uncovered_children=None, pending_terms=None):
        yield json.dumps({"content": action_text, "done": False})
        yield json.dumps({"content": "", "done": True})
    return fake


@pytest.mark.asyncio
async def test_question_queue_enqueues_dedupes_and_status(client, monkeypatch):
    created = await _room(client, monkeypatch)
    text = "依赖数组决定什么时候重跑"
    dim = _dim("accuracy", 0.6, text, follow_up=["问题 A", "问题 B"])
    monkeypatch.setattr(feynman_service, "diagnose_rubric", _fake_diag([dim]))
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    await _send_message(client, created["id"], text)
    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    queue = detail["question_queue"]
    assert [q["question"] for q in queue] == ["问题 A", "问题 B"]
    assert all(q["status"] == "open" for q in queue)

    # 同一问题再出现不重复入队
    await _send_message(client, created["id"], text)
    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert len(detail["question_queue"]) == 2

    qid = queue[0]["id"]
    updated = (await client.put(
        f"/api/feynman/topics/{created['id']}/questions/{qid}", json={"status": "resolved"},
    )).json()
    assert updated["status"] == "resolved"
    assert (await client.put(
        f"/api/feynman/topics/{created['id']}/questions/{qid}", json={"status": "open"},
    )).json()["status"] == "open"

    # 忽略 = 直接从队列删除
    did = queue[1]["id"]
    assert (await client.delete(
        f"/api/feynman/topics/{created['id']}/questions/{did}",
    )).status_code == 204
    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert [q["question"] for q in detail["question_queue"]] == ["问题 A"]


@pytest.mark.asyncio
async def test_send_message_diagnosis_and_evidence(client, monkeypatch):
    created = await _room(client, monkeypatch)
    text = "依赖数组决定什么时候重跑"
    monkeypatch.setattr(
        feynman_service, "diagnose_rubric",
        _fake_diag([_dim("accuracy", 0.6, text)], node_id=None),
    )
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream("你把依赖数组讲对了"))

    status, raw = await _send_message(client, created["id"], text)
    assert status == 200
    events = _parse_sse(raw)
    assert events[0]["type"] == "diagnosis"
    assert events[0]["action"] == "socratic"
    # 准确性 0.6 不算短板；无术语简化是劣化指标不追 → 补下一个没测的维度
    assert events[0]["focus_dimension"] == "causality"
    assert events[0]["dimensions"][0]["dimension"] == "accuracy"
    assert events[0]["node_id"] == "1"
    assert events[0]["covered_children"] == []
    assert events[0]["mentioned_children"] == []
    assert events[0]["coverage"] == 0.0  # 主题 1 有两个子点，一个都没覆盖
    assert events[0]["degraded"] is False
    assert any("依赖数组" in e.get("content", "") for e in events if e["type"] == "response")

    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert len(detail["messages"]) == 2
    assert detail["messages"][1]["role"] == "ai"
    assert detail["messages"][1]["level"] is None
    assert detail["messages"][1]["action"] == "socratic"
    assert len(detail["evidence"]) == 1
    ev = detail["evidence"][0]
    assert ev["dimension"] == "accuracy"
    assert ev["score"] == 0.6
    assert ev["evidence"] == [text]
    assert ev["node_id"] == "1"
    assert ev["message_id"] == detail["messages"][0]["id"]
    assert detail["rubric_state"]["dimensions"]["accuracy"] == {
        "stable": 0.6, "latest": 0.6, "count": 1, "effective": 0.6,
    }


@pytest.mark.asyncio
async def test_send_message_off_topic_prompts_switch(client, monkeypatch):
    """跑去讲房间里的另一个主题：不评分、不落证据，提示用户切主题。"""
    created = await _room(client, monkeypatch, ["1", "2"])
    text = "块2 我讲一下：它没有子点，只是一个独立主题。"

    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        return {
            "dimensions": [_dim("accuracy", 0.9, "块2 我讲一下")],
            "off_topic": {"node_id": "2", "evidence": ["块2 我讲一下"]},
            "node_id": focus_node_id,
            "covered_children": [],
            "mentioned_children": [],
            "term_issues": [],
        }

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream("不该走到这里"))

    status, raw = await _send_message(client, created["id"], text, node_id="1")
    assert status == 200
    events = _parse_sse(raw)
    diag = events[0]
    assert diag["type"] == "diagnosis"
    assert diag["action"] == "off_topic"
    assert diag["off_topic"] == {"node_id": "2", "title": "块2"}
    assert diag["dimensions"] == []
    assert diag["covered_children"] == [] and diag["mentioned_children"] == []
    assert not any("不该走到这里" in e.get("content", "") for e in events)
    assert any("块2" in e.get("content", "") and "切到" in e.get("content", "") for e in events)

    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert detail["evidence"] == []
    assert detail["messages"][1]["action"] == "off_topic"


@pytest.mark.asyncio
async def test_round_reflection_frame(client, monkeypatch):
    """每轮旁听反馈：diagnosis 之后给一句表扬 + 一句复述，再进 room 回应。"""
    created = await _room(client, monkeypatch)
    text = "依赖数组决定什么时候重跑"
    monkeypatch.setattr(
        feynman_service, "diagnose_rubric",
        _fake_diag([_dim("accuracy", 0.6, text)], node_id=None),
    )
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    async def fake_reflect(name, content):
        return {"praise": "你讲清了依赖数组的作用", "listen": "我听到你说依赖数组决定重跑时机"}

    monkeypatch.setattr(feynman_service, "reflect_round", fake_reflect)

    _, raw = await _send_message(client, created["id"], text)
    events = _parse_sse(raw)
    assert [e["type"] for e in events[:3]] == ["diagnosis", "reflection", "response"]
    assert events[1]["praise"] == "你讲清了依赖数组的作用"
    assert events[1]["listen"] == "我听到你说依赖数组决定重跑时机"


@pytest.mark.asyncio
async def test_send_message_overwrites_skill_self_assessment(client, monkeypatch):
    """费曼讲到子点就覆盖技能上的第三层自评：覆盖=2，只提及=1；没讲到的节点不动"""
    created = await _room(client, monkeypatch)
    graph_url = f"/api/skills/{created['skill_id']}/graph"

    covered_text = "子点一靠依赖数组决定什么时候重跑"
    monkeypatch.setattr(feynman_service, "diagnose_rubric", _fake_diag(
        [_dim("accuracy", 0.6, covered_text)],
        covered_children=[{"node_id": "1.1", "evidence": [covered_text]}],
    ))
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())
    await _send_message(client, created["id"], covered_text)
    assert (await client.get(graph_url)).json()["self_assessment"] == {"1.1": 2}

    mentioned_text = "子点二好像和闭包有关系"
    monkeypatch.setattr(feynman_service, "diagnose_rubric", _fake_diag(
        [_dim("accuracy", 0.3, mentioned_text)],
        mentioned_children=[{"node_id": "1.2", "evidence": [mentioned_text]}],
    ))
    await _send_message(client, created["id"], mentioned_text)
    assert (await client.get(graph_url)).json()["self_assessment"] == {"1.1": 2, "1.2": 1}


@pytest.mark.asyncio
async def test_send_message_fact_check_then_term(client, monkeypatch):
    created = await _room(client, monkeypatch)
    latest = {"text": "依赖数组在每次渲染都会重建"}

    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        return {
            "dimensions": [_dim("accuracy", 0.3, latest["text"], missing=["依赖数组不是每次重建"])],
            "term_issues": [{"term": "依赖数组", "layers": ["是什么", "什么时候重跑"], "reason": "关键因果"}],
            "node_id": None,
            "degraded": False,
        }

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    _, raw = await _send_message(client, created["id"], latest["text"])
    assert _parse_sse(raw)[0]["action"] == "fact_check"

    latest["text"] = "不对，依赖数组是引用比较"
    _, raw = await _send_message(client, created["id"], latest["text"])
    assert _parse_sse(raw)[0]["action"] == "fact_check"  # 连续第二次仍然核验

    latest["text"] = "依赖数组用 Object.is 比较每一项"
    _, raw = await _send_message(client, created["id"], latest["text"])
    # 连续两次事实核验后不再问第三次，术语有问题 → 解压
    assert _parse_sse(raw)[0]["action"] == "term_decompress"


@pytest.mark.asyncio
async def test_send_message_term_decompress_only_once_then_socratic(client, monkeypatch):
    created = await _room(client, monkeypatch)
    latest = {"text": "依赖数组就是 deps 数组"}
    terms = [{"term": "依赖数组", "layers": ["是什么", "解决什么问题"], "reason": "术语太密"}]

    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        return {
            "dimensions": [_dim("simplification", 0.3, latest["text"], missing=["用日常语言解释"])],
            "term_issues": terms,
            "node_id": None,
            "degraded": False,
        }

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    _, raw = await _send_message(client, created["id"], latest["text"])
    assert _parse_sse(raw)[0]["action"] == "term_decompress"

    latest["text"] = "deps 数组决定什么时候重新执行"
    _, raw = await _send_message(client, created["id"], latest["text"])
    first = _parse_sse(raw)[0]
    assert first["action"] == "socratic"
    assert first["focus_dimension"] == "simplification"


@pytest.mark.asyncio
async def test_term_queue_asks_one_per_round_resolves_and_persists(client, monkeypatch):
    created = await _room(client, monkeypatch)
    latest = {"text": "依赖数组就是 deps 数组，闭包和 useEffect 也一样"}
    seen_pending = []

    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        seen_pending.append([t["term"] for t in pending_terms or []])
        if len(seen_pending) == 1:
            return {
                "dimensions": [_dim("simplification", 0.3, latest["text"], missing=["用日常语言解释"])],
                "term_issues": [
                    {"term": "依赖数组", "layers": ["是什么"]},
                    {"term": "闭包", "layers": ["是什么"]},
                ],
                "node_id": None,
                "degraded": False,
            }
        return {
            "dimensions": [_dim("simplification", 0.6, latest["text"])],
            "resolved_terms": [
                {"term": "依赖数组", "evidence": ["deps 数组决定什么时候重新执行"]},
            ],
            "node_id": None,
            "degraded": False,
        }

    captured = {}

    async def fake_stream(name, messages, action, focus_dimension, updates, term_issues,
                          degraded=False, uncovered_children=None, pending_terms=None):
        captured["action"] = action
        captured["pending_terms"] = list(pending_terms or [])
        yield json.dumps({"content": "回应", "done": True})

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", fake_stream)

    # 第 1 轮：一次诊断出两个术语，只把队首交给回复模型，队列全量落库
    _, raw = await _send_message(client, created["id"], latest["text"])
    assert _parse_sse(raw)[0]["action"] == "term_decompress"
    assert captured["pending_terms"] == ["依赖数组", "闭包"]
    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert [t["term"] for t in detail["pending_terms"]] == ["依赖数组", "闭包"]
    assert detail["pending_terms"][0]["asked"] == 1

    # 第 2 轮：用户讲清了队首；上一轮刚解压过 → 这轮换追问，队列只留闭包
    latest["text"] = "deps 数组决定什么时候重新执行"
    _, raw = await _send_message(client, created["id"], latest["text"])
    assert _parse_sse(raw)[0]["action"] == "socratic"
    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert [t["term"] for t in detail["pending_terms"]] == ["闭包"]

    # 第 3 轮：队列非空 → 术语解压轮到闭包，不会漏 question
    latest["text"] = "闭包会捕获外层变量"
    _, raw = await _send_message(client, created["id"], latest["text"])
    assert _parse_sse(raw)[0]["action"] == "term_decompress"
    assert captured["pending_terms"] == ["闭包"]


@pytest.mark.asyncio
async def test_send_message_drops_ungrounded_evidence(client, monkeypatch):
    created = await _room(client, monkeypatch)
    monkeypatch.setattr(
        feynman_service, "diagnose_rubric",
        _fake_diag([_dim("accuracy", 0.6, "用户根本没说过这句话")]),
    )
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    _, raw = await _send_message(client, created["id"], "依赖数组决定重跑")
    first = _parse_sse(raw)[0]
    assert first["dimensions"] == []
    assert first["degraded"] is False

    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert detail["evidence"] == []
    assert detail["weak_points"] == []


@pytest.mark.asyncio
async def test_send_message_degraded_does_not_clear_problems(client, monkeypatch):
    created = await _room(client, monkeypatch)
    await client.post(f"/api/feynman/topics/{created['id']}/problems", json={"content": "依赖数组说不清"})
    monkeypatch.setattr(feynman_service, "diagnose_rubric", _fake_diag([], degraded=True))
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    _, raw = await _send_message(client, created["id"], "我讲完了")
    assert _parse_sse(raw)[0]["degraded"] is True

    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert detail["problems"][0]["status"] == "open"
    assert detail["evidence"] == []


@pytest.mark.asyncio
async def test_send_message_empty_rejected(client, monkeypatch):
    created = await _room(client, monkeypatch)
    resp = await client.post(f"/api/feynman/topics/{created['id']}/message", json={"content": " ", "node_id": "1"})
    assert resp.status_code == 400


@pytest.mark.asyncio
async def test_send_message_requires_topic(client, monkeypatch):
    """取消自由讲解：每一轮都要先选主题"""
    created = await _room(client, monkeypatch)
    resp = await client.post(f"/api/feynman/topics/{created['id']}/message", json={"content": "随便讲讲"})
    assert resp.status_code == 400


@pytest.mark.asyncio
async def test_send_message_rejects_child_as_topic(client, monkeypatch):
    created = await _room(client, monkeypatch)
    resp = await client.post(
        f"/api/feynman/topics/{created['id']}/message",
        json={"content": "讲", "node_id": "1.1"},
    )
    assert resp.status_code == 400


# ─── 五维证据 + 覆盖 → 图谱主题分 ──────────────────────
@pytest.mark.asyncio
async def test_five_dimensions_write_graph_score_once(client, monkeypatch):
    """五维都有稳定值才写图谱；无子点主题覆盖率按 100% → 全 0.9 = 90"""
    created = await _room(client, monkeypatch, ["2"])
    skill_id = created["skill_id"]

    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        text = messages[-1]["content"]
        if "边界" in text:
            dims = [
                _dim("simplification", 0.9, text),
                _dim("transfer", 0.9, text),
            ]
        else:
            dims = [
                _dim("accuracy", 0.9, text),
                _dim("causality", 0.9, text),
                _dim("boundary", 0.9, text),
            ]
        return {"dimensions": dims, "term_issues": [], "node_id": "2", "degraded": False}

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    await _send_message(client, created["id"], "准确、无术语、因果都讲清了", node_id="2")
    await _send_message(client, created["id"], "边界和迁移也补上了", node_id="2")

    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert len(detail["evidence"]) == 5
    assert detail["rubric_state"]["ready"] is True

    graph = (await client.get(f"/api/skills/{skill_id}/graph")).json()
    assert graph["scores"]["2"]["score"] == 90
    assert graph["scores"]["2"]["own"] == 1  # 费曼主题分算一条直接证据
    assert graph["scores"]["1"]["score"] is None


@pytest.mark.asyncio
async def test_coverage_multiplies_score_and_persists(client, monkeypatch):
    """覆盖率 × 准确性档位；讲到的子点标绿并落 covered_points（只增不减）"""
    created = await _room(client, monkeypatch, ["1"])
    skill_id = created["skill_id"]

    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        text = messages[-1]["content"]
        if "边界" in text:
            dims = [_dim("accuracy", 0.9, text), _dim("causality", 0.9, text), _dim("boundary", 0.9, text)]
            covered = [{"node_id": "1.1", "evidence": ["准确因果边界都讲了"]}]
        else:
            dims = [_dim("simplification", 0.9, text), _dim("transfer", 0.9, text)]
            covered = []
        return {
            "dimensions": dims, "term_issues": [], "node_id": "1",
            "covered_children": covered, "degraded": False,
        }

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    _, raw = await _send_message(client, created["id"], "准确因果边界都讲了", node_id="1")
    first = _parse_sse(raw)[0]
    assert first["covered_children"] == [{"node_id": "1.1", "evidence": ["准确因果边界都讲了"]}]
    assert first["coverage"] == 0.5

    await _send_message(client, created["id"], "简化和迁移也讲了", node_id="1")

    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert detail["covered_points"] == ["1.1"]
    assert detail["rubric_state"]["ready"] is True

    graph = (await client.get(f"/api/skills/{skill_id}/graph")).json()
    assert graph["scores"]["1"]["score"] == 68  # 90 × max(0.5, 0.75)，其余四维全 0.9 不扣分
    assert graph["scores"]["1.1"]["covered"] is True
    assert graph["scores"]["1.2"]["covered"] is False


@pytest.mark.asyncio
async def test_mention_is_hint_only_and_survives_low_accuracy(client, monkeypatch):
    """提及不计覆盖；本轮准确性低时覆盖被清空，但提及保留为黄框提示"""
    created = await _room(client, monkeypatch, ["1"])

    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        text = messages[-1]["content"]
        if "我说错了" in text:
            dims = [_dim("accuracy", 0.3, text)]
            covered = [{"node_id": "1.2", "evidence": ["子点二"]}]
            mentioned = [{"node_id": "1.2", "evidence": ["子点二"]}]
        else:
            dims = [
                _dim("accuracy", 0.9, text),
                _dim("causality", 0.9, text),
                _dim("boundary", 0.9, text),
            ]
            covered = [{"node_id": "1.1", "evidence": ["子点一讲清了"]}]
            mentioned = [{"node_id": "1.2", "evidence": ["子点二"]}]
        return {
            "dimensions": dims, "term_issues": [], "node_id": "1",
            "covered_children": covered, "mentioned_children": mentioned,
            "degraded": False,
        }

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream("房间回应"))

    _, raw = await _send_message(client, created["id"], "子点一讲清了，子点二", node_id="1")
    first = _parse_sse(raw)[0]
    assert first["covered_children"] == [{"node_id": "1.1", "evidence": ["子点一讲清了"]}]
    assert first["mentioned_children"] == [{"node_id": "1.2", "evidence": ["子点二"]}]
    assert first["coverage"] == 0.5  # 提及不算覆盖率

    _, raw = await _send_message(client, created["id"], "子点二我说错了", node_id="1")
    second = _parse_sse(raw)[0]
    assert second["covered_children"] == []  # 准确性 0.3 不能标绿
    assert second["mentioned_children"] == [{"node_id": "1.2", "evidence": ["子点二"]}]
    assert second["coverage"] == 0.5

    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert detail["covered_points"] == ["1.1"]
    assert detail["mentioned_points"] == ["1.2"]


@pytest.mark.asyncio
async def test_coverage_requires_same_turn_accuracy_06_but_mention_stays(client, monkeypatch):
    """覆盖必须由本轮准确性 ≥0.6 背书；没给准确性时覆盖清空，提及保留"""
    created = await _room(client, monkeypatch, ["1"])

    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        text = messages[-1]["content"]
        dims = [_dim("causality", 0.9, text)] if "没给准确性" in text else [_dim("accuracy", 0.9, text)]
        return {
            "dimensions": dims, "term_issues": [], "node_id": "1",
            "covered_children": [{"node_id": "1.1", "evidence": [text]}],
            "mentioned_children": [{"node_id": "1.2", "evidence": [text]}],
            "degraded": False,
        }

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    _, raw = await _send_message(client, created["id"], "没给准确性但也讲了子点")
    first = _parse_sse(raw)[0]
    assert first["covered_children"] == []
    assert first["mentioned_children"] == [{"node_id": "1.2", "evidence": ["没给准确性但也讲了子点"]}]
    assert first["coverage"] == 0.0

    _, raw = await _send_message(client, created["id"], "这次准确性给了 0.9")
    second = _parse_sse(raw)[0]
    assert second["covered_children"] == [{"node_id": "1.1", "evidence": ["这次准确性给了 0.9"]}]
    assert second["mentioned_children"] == [{"node_id": "1.2", "evidence": ["这次准确性给了 0.9"]}]


@pytest.mark.asyncio
async def test_accuracy_downgrade_creates_updates_and_resolves_problem(client, monkeypatch):
    """准确性首次 ≤0.6 或确认降级 → 问题框自动记一条；回到 0.9 自动解决"""
    created = await _room(client, monkeypatch, ["1"])
    score = {"value": 0.3}

    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        text = messages[-1]["content"]
        return {
            "dimensions": [_dim("accuracy", score["value"], text, summary="依赖数组的执行时机")],
            "term_issues": [], "node_id": "1", "degraded": False,
        }

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    _, raw = await _send_message(client, created["id"], "第一次就讲错了")
    assert _parse_sse(raw)[0]["action"] == "fact_check"  # 首次低分先保级
    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert [p for p in detail["problems"] if p["source"] == "rubric"] == []

    # 保级回答仍然低 → 确认，落问题单
    await _send_message(client, created["id"], "还是讲错")
    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    auto = [p for p in detail["problems"] if p["source"] == "rubric" and p["status"] == "open"]
    assert len(auto) == 1
    assert auto[0]["content"] == "依赖数组的执行时机"

    # 同一分数不重复建项
    await _send_message(client, created["id"], "第三次还错")
    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    auto = [p for p in detail["problems"] if p["source"] == "rubric" and p["status"] == "open"]
    assert len(auto) == 1

    # 回到 0.9 → 自动解决
    score["value"] = 0.9
    await _send_message(client, created["id"], "这次讲对了")
    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    auto = [p for p in detail["problems"] if p["source"] == "rubric"]
    assert auto[0]["status"] == "resolved"


@pytest.mark.asyncio
async def test_child_error_only_affects_coverage_not_topic_accuracy(client, monkeypatch):
    """子点专属的错误只落子点（黄框），不写进主题的准确性稳定值"""
    created = await _room(client, monkeypatch, ["1"])
    turn = {"n": 0}

    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        text = messages[-1]["content"]
        turn["n"] += 1
        if turn["n"] == 1:
            return {
                "dimensions": [_dim("accuracy", 0.9, text)],
                "term_issues": [], "node_id": "1", "degraded": False,
            }
        if turn["n"] == 2:
            return {
                "dimensions": [_dim("accuracy", 0.3, text, node_id="1.2")],
                "term_issues": [], "node_id": "1", "degraded": False,
                "mentioned_children": [{"node_id": "1.2", "evidence": [text]}],
            }
        return {
            "dimensions": [_dim("accuracy", 0.9, text, node_id="1.1")],
            "term_issues": [], "node_id": "1", "degraded": False,
            "covered_children": [{"node_id": "1.1", "evidence": [text]}],
        }

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    await _send_message(client, created["id"], "主题整体讲对了")
    await _send_message(client, created["id"], "向量召回讲错了")
    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert detail["rubric_state"]["dimensions"]["accuracy"]["stable"] == 0.9
    assert detail["mentioned_points"] == ["1.2"]
    assert any(
        e["node_id"] == "1.2" and e["dimension"] == "accuracy"
        for e in detail["evidence"]
    )

    # 子点讲对（≥0.6）仍记到主题上，并标绿
    await _send_message(client, created["id"], "切分与索引讲对了")
    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert detail["rubric_state"]["dimensions"]["accuracy"]["stable"] == 0.9
    assert detail["covered_points"] == ["1.1"]
    topic_rows = [
        e for e in detail["evidence"]
        if e["dimension"] == "accuracy" and e["node_id"] == "1"
    ]
    assert len(topic_rows) == 2


@pytest.mark.asyncio
async def test_ready_room_targets_uncovered_children(client, monkeypatch):
    """五维齐后把还没讲到的子点传给房间；没齐时不传"""
    created = await _room(client, monkeypatch, ["1"])
    seen = {}

    async def fake_diag(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        text = messages[-1]["content"]
        if "边界" in text:
            dims = [
                _dim("accuracy", 0.9, text),
                _dim("causality", 0.9, text),
                _dim("boundary", 0.9, text),
            ]
            covered = [{"node_id": "1.1", "evidence": ["准确因果边界都讲了"]}]
        else:
            dims = [_dim("simplification", 0.9, text), _dim("transfer", 0.9, text)]
            covered = []
        return {
            "dimensions": dims, "term_issues": [], "node_id": "1",
            "covered_children": covered, "degraded": False,
        }

    async def fake_stream(name, messages, action, focus_dimension, updates, term_issues,
                          degraded=False, uncovered_children=None, pending_terms=None):
        seen["uncovered"] = uncovered_children
        yield json.dumps({"content": "房间回应", "done": True})

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake_diag)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", fake_stream)

    await _send_message(client, created["id"], "准确因果边界都讲了")
    assert seen["uncovered"] == []  # 五维没齐，先追维度

    await _send_message(client, created["id"], "简化和迁移也讲了")
    assert [(c["id"], c["title"], c["state"]) for c in seen["uncovered"]] == [
        ("1.2", "子2", "none")
    ]


@pytest.mark.asyncio
async def test_hard_error_alone_does_not_write_graph(client, monkeypatch):
    """准确性硬错误用于选动作，但五维没齐不出分"""
    created = await _room(client, monkeypatch, ["2"])
    skill_id = created["skill_id"]
    text = "依赖数组每次渲染都重建"

    async def fake(name, messages, points, focus_node_id, evidenced, pending_terms=None):
        return {
            "dimensions": [_dim("accuracy", 0.3, text, missing=["依赖数组不是每次重建"])],
            "term_issues": [],
            "node_id": "2",
            "degraded": False,
        }

    monkeypatch.setattr(feynman_service, "diagnose_rubric", fake)
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())

    _, raw = await _send_message(client, created["id"], text, node_id="2")
    assert _parse_sse(raw)[0]["hard_error"] is True

    graph = (await client.get(f"/api/skills/{skill_id}/graph")).json()
    assert graph["scores"]["2"]["score"] is None


# ─── 路由：PPT 报告 ────────────────────────────────────
@pytest.mark.asyncio
async def test_report_generates_pptx_and_uses_rubric_profile(client, monkeypatch):
    created = await _room(client, monkeypatch, ["2"])
    text = "依赖数组讲反了"
    captured = {}

    monkeypatch.setattr(
        feynman_service, "diagnose_rubric",
        _fake_diag([_dim("accuracy", 0.3, text, missing=["依赖数组不是每次重建"])]),
    )
    monkeypatch.setattr(feynman_service, "feynman_room_stream", _fake_stream())
    await _send_message(client, created["id"], text, node_id="2")

    async def fake_report(name, messages, weak_points=None, profile=""):
        captured["weak_points"] = weak_points
        captured["profile"] = profile
        return {
            "title": "React Hooks 学习报告",
            "summary": "学会了状态管理",
            "slides": [{"title": "概览", "bullets": ["要点1", "要点2"]}],
            "weak_points": (weak_points or []) + ["依赖数组理解不深"],
        }

    monkeypatch.setattr(feynman_service, "generate_report_slides", fake_report)

    resp = await client.post(f"/api/feynman/topics/{created['id']}/report")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("application/vnd.openxmlformats-officedocument")
    assert len(resp.content) > 1000

    assert "准确性" in captured["profile"]
    assert "依赖数组不是每次重建" in captured["weak_points"]
    assert any("准确性" in w for w in captured["weak_points"])

    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert detail["status"] == "completed"
    assert detail["learning_summary"]["title"] == "React Hooks 学习报告"


@pytest.mark.asyncio
async def test_report_topic_not_found(client):
    resp = await client.post("/api/feynman/topics/99999/report")
    assert resp.status_code == 404


# ─── 建房开场：示例讲述 + 鼓励，只生成一次，之后回放 ─────────
@pytest.mark.asyncio
async def test_opening_seeds_user_example_then_replays(client, monkeypatch):
    created = await _room(client, monkeypatch)
    calls = {"n": 0}

    async def fake_opening(skill_name, room_name, titles):
        calls["n"] += 1
        assert titles == ["块1"]
        return {
            "seed": "大概是把检索到的内容塞给模型？我记得主要是向量和重排。",
            "feedback": "框架有了，顺着这个思路继续往下讲就行。",
        }

    monkeypatch.setattr(feynman_service, "feynman_opening", fake_opening)

    first = await client.post(f"/api/feynman/topics/{created['id']}/opening")
    assert first.status_code == 200
    assert '"type": "seed"' in first.text
    assert "向量和重排" in first.text
    assert "框架有了" in first.text
    assert calls["n"] == 1

    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    msgs = detail["messages"]
    assert [m["action"] for m in msgs] == ["opening_hint", "opening"]
    assert msgs[0]["role"] == "user" and "向量" in msgs[0]["content"]
    assert msgs[1]["role"] == "ai" and "框架有了" in msgs[1]["content"]

    # 第二次调：直接回放库里的两条，不再调 AI
    async def boom(*_a):
        raise AssertionError("不应再生成")

    monkeypatch.setattr(feynman_service, "feynman_opening", boom)
    second = await client.post(f"/api/feynman/topics/{created['id']}/opening")
    assert '"type": "seed"' in second.text
    assert "向量和重排" in second.text
    assert calls["n"] == 1


@pytest.mark.asyncio
async def test_opening_degraded_saves_nothing(client, monkeypatch):
    created = await _room(client, monkeypatch)

    async def empty_opening(*_a):
        return {}

    monkeypatch.setattr(feynman_service, "feynman_opening", empty_opening)
    resp = await client.post(f"/api/feynman/topics/{created['id']}/opening")
    assert resp.status_code == 200
    assert '"degraded": true' in resp.text

    detail = (await client.get(f"/api/feynman/topics/{created['id']}")).json()
    assert detail["messages"] == []
