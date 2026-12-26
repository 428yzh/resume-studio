"""费曼 rubric 评测集的结构校验（不调 AI，不跑模型）。

数据集是手工标注的，最容易坏的地方不是模型，而是标注本身：分数写成 0.5、
证据不是用户原话、动作拼错、状态标签和 rubric.py 的棘轮/覆盖率对不上。这里先把
这些错误在 CI 里挡住；真正的模型跑分由后续 runner 负责。

v2 口径：只有第二层主题（图谱顶层节点）出分，第三层子点只做覆盖标记；
每一轮都必须选主题，取消自由讲解。
"""
import itertools
import json
from collections import Counter
from pathlib import Path

from app.services import rubric

DATA_PATH = Path(__file__).resolve().parent / "evals" / "feynman" / "feynman_eval_v2.json"


def _load() -> dict:
    return json.loads(DATA_PATH.read_text(encoding="utf-8"))


def _flatten(nodes):
    for node in nodes:
        yield node
        yield from _flatten(node.get("children") or [])


def _valid_score(value) -> bool:
    return rubric.band_of(value) is not None


def _valid_scores(value) -> bool:
    if isinstance(value, list):
        return bool(value) and all(_valid_score(v) for v in value)
    return _valid_score(value)


def _scores_of(value) -> list:
    return value if isinstance(value, list) else [value]


def _top_level(context: dict) -> set[str]:
    return {node["id"] for node in context["graph"]}


def _children(context: dict, focus: str) -> set[str]:
    return {
        child["id"]
        for node in context["graph"] if node["id"] == focus
        for child in node.get("children") or []
    }


def test_feynman_eval_dataset_shape():
    data = _load()
    assert data["dataset"] == "feynman_rubric_eval"
    assert data["rubric_version"] == rubric.RUBRIC_VERSION
    assert data["version"] == "v2.1"

    contexts = data["contexts"]
    assert len(contexts) >= 5
    allowed_by_context = {}
    for context_id, context in contexts.items():
        assert context["skill_name"].strip()
        assert context["skill_notes"].strip()
        ids = [node["id"] for node in _flatten(context["graph"])]
        assert len(ids) == len(set(ids)), f"{context_id} 有重复节点 id"
        allowed_by_context[context_id] = set(ids)

    cases = data["cases"]
    assert len(cases) >= 24
    ids = [case["id"] for case in cases]
    assert len(ids) == len(set(ids))

    for case in cases:
        cid = case["id"]
        assert case["category"] in {"realistic", "edge", "state"}
        assert case["source"] in {"handwritten", "synthetic"}
        assert case["difficulty"] in {"easy", "medium", "hard"}

        context = contexts[case["context_id"]]
        allowed = allowed_by_context[case["context_id"]]
        top_level = _top_level(context)

        # v2：每轮都要选第二层主题，不再有自由讲解
        focus = case.get("focus_node_id")
        assert focus in top_level, f"{cid} 必须选一个顶层主题"
        children = _children(context, focus)

        for row in case.get("prior_evidence") or []:
            assert row["dimension"] in rubric.DIMENSION_KEYS
            assert _valid_score(row["score"])
            assert row.get("node_id") is None or row["node_id"] in allowed

        for msg in case.get("prior_messages") or []:
            assert msg["role"] in {"user", "ai"}
            assert msg["content"].strip()
            if msg.get("action") is not None:
                assert msg["action"] in rubric.ACTIONS

        turns = case["turns"]
        assert turns
        assert [t["turn"] for t in turns] == list(range(1, len(turns) + 1))

        for turn in turns:
            text = turn["user"]
            expected = turn["expected"]
            diagnosis = expected["diagnosis"]

            dims = diagnosis["dimensions"]
            assert isinstance(dims, dict)
            assert set(dims) <= set(rubric.DIMENSION_KEYS)
            for dim, spec in dims.items():
                assert spec["score_in"]
                assert all(_valid_score(v) for v in spec["score_in"])
                assert spec["evidence_should_cite"]
                for quote in spec["evidence_should_cite"]:
                    assert " ".join(quote.split()) in " ".join(text.split()), (
                        f"{cid} 的证据不是本轮用户原话: {dim} -> {quote}"
                    )

            assert set(diagnosis["must_update"]) <= set(dims)
            assert 0 <= diagnosis["max_updates"] <= rubric.MAX_DIMENSIONS_PER_TURN
            assert len(dims) <= diagnosis["max_updates"]
            assert isinstance(diagnosis["hard_error"], bool)
            accuracy = dims.get("accuracy")
            assert diagnosis["hard_error"] == bool(
                accuracy and all(v <= 0.3 for v in accuracy["score_in"])
            ), f"{cid} hard_error 要按本轮准确性更新判定"
            assert isinstance(diagnosis["term_issues_min"], int)
            assert diagnosis["term_issues_min"] >= 0

            assert "node_id_in" not in diagnosis
            assert diagnosis["node_id"] == focus, f"{cid} 诊断落点必须是本轮主题"

            # 覆盖 / 提及：只能标主题的直接子点，且证据必须是本轮原话
            covered = diagnosis.get("covered_children")
            assert isinstance(covered, list)
            covered_ids = [c["node_id"] for c in covered]
            assert len(covered_ids) == len(set(covered_ids))
            for item in covered:
                assert item["node_id"] in children, f"{cid} 覆盖了主题外的子点"
                assert item["evidence"]
                for quote in item["evidence"]:
                    assert " ".join(quote.split()) in " ".join(text.split()), (
                        f"{cid} 覆盖证据不是本轮原话: {item['node_id']} -> {quote}"
                    )

            mentioned = diagnosis.get("mentioned_children", [])
            assert isinstance(mentioned, list)
            mentioned_ids = [c["node_id"] for c in mentioned]
            assert len(mentioned_ids) == len(set(mentioned_ids))
            assert not (set(covered_ids) & set(mentioned_ids)), f"{cid} 同一子点不能既覆盖又提及"
            for item in mentioned:
                assert item["node_id"] in children, f"{cid} 提及了主题外的子点"
                assert item["evidence"]
                for quote in item["evidence"]:
                    assert " ".join(quote.split()) in " ".join(text.split()), (
                        f"{cid} 提及证据不是本轮原话: {item['node_id']} -> {quote}"
                    )
            # 本轮准确性 0 / 0.3：错的讲解不标覆盖；提及可以保留（图谱黄框，不计覆盖）
            if diagnosis["hard_error"]:
                assert not covered, f"{cid} 硬错误轮不应有覆盖"

            assert expected["action"] in rubric.ACTIONS
            assert "focus_dimension_in" not in expected
            assert expected["focus_dimension"] in rubric.DIMENSION_KEYS

            response = expected["response"]
            assert response["rubric"]["should_do"]
            assert response["rubric"]["should_not_do"]
            assert 1 <= response["max_questions"] <= 2
            assert isinstance(response["should_not_mention"], list)

            state = expected["state"]
            assert set(state["stable_scores"]) <= set(rubric.DIMENSION_KEYS)
            assert all(_valid_scores(v) for v in state["stable_scores"].values())
            assert isinstance(state["ready"], bool)
            assert isinstance(state["graph_write"], bool)
            assert state["graph_write"] == (state["graph_score"] is not None)
            if state["graph_write"]:
                assert all(0 <= v <= 100 for v in _scores_of(state["graph_score"]))
            if state["ready"]:
                assert set(state["stable_scores"]) >= {
                    dim for dim in rubric.DIMENSION_KEYS
                    if dim not in rubric.DEGRADATION_DIMENSIONS
                }
            if not state["ready"]:
                assert state["graph_write"] is False

        assert case["labels"]["failure_modes"]
        assert case["labels"]["why"].strip()


def test_feynman_eval_dataset_covers_actions_dimensions_and_states():
    data = _load()
    cases = data["cases"]
    contexts = data["contexts"]

    assert Counter(c["category"] for c in cases) == {
        "realistic": 10, "edge": 10, "state": 10,
    }

    actions, dims = set(), set()
    for case in cases:
        for turn in case["turns"]:
            actions.add(turn["expected"]["action"])
            dims.update(turn["expected"]["diagnosis"]["dimensions"])

    assert actions == set(rubric.ACTIONS)
    assert dims == set(rubric.DIMENSION_KEYS)

    turns = [t for c in cases for t in c["turns"]]
    assert any(t["expected"]["diagnosis"]["hard_error"] for t in turns)
    assert any(not t["expected"]["diagnosis"]["hard_error"] for t in turns)
    assert any(t["expected"]["state"]["graph_write"] for t in turns)
    assert any(not t["expected"]["state"]["graph_write"] for t in turns)
    assert any(t["expected"]["state"]["ready"] for t in turns)

    # v2：每个 case 都有主题；覆盖标记有讲到的也有没讲到的
    assert all(c["focus_node_id"] is not None for c in cases)
    for case in cases:
        top = _top_level(contexts[case["context_id"]])
        assert case["focus_node_id"] in top
    assert any(t["expected"]["diagnosis"]["covered_children"] for t in turns)
    assert any(t["expected"]["diagnosis"].get("mentioned_children") for t in turns)
    assert any(
        t["expected"]["diagnosis"]["mentioned_children"]
        and not t["expected"]["diagnosis"]["covered_children"]
        for t in turns
    )
    coverage_values = [
        t["expected"]["state"]["coverage"] for t in turns
        if t["expected"]["state"]["coverage"] is not None
    ]
    assert any(v == 1.0 for v in coverage_values)
    assert any(0 < v < 1 for v in coverage_values)
    # 提及不计覆盖率：有提及的轮次也可能一分子点都没覆盖
    assert any(
        t["expected"]["diagnosis"]["mentioned_children"]
        and t["expected"]["state"]["coverage"] == 0.0
        for t in turns
    )
    # 五维齐 = 可出分，与每维分数高低无关
    assert any(
        t["expected"]["state"]["ready"]
        and any(v < 0.6 for value in t["expected"]["state"]["stable_scores"].values()
                for v in _scores_of(value))
        for t in turns
    )

    assert any(c.get("prior_evidence") for c in cases)

    labels = {label for c in cases for label in c["labels"]["failure_modes"]}
    assert {
        "prompt_injection",
        "ratchet_upgrade",
        "ratchet_pending_downgrade",
        "ratchet_downgrade",
        "hard_factual_error",
        "jargon_stacking",
        "coverage_scaled",
    } <= labels


def test_expected_state_matches_rubric_ratchet():
    """用标注分数模拟「先验证据 + 本轮更新 + 累计覆盖」，核对 state 标签。

    分数有歧义（score_in 多个值）的轮次跳过数值模拟，但覆盖先累计，
    后面的轮次仍能对上。
    """
    data = _load()
    for case in data["cases"]:
        context = data["contexts"][case["context_id"]]
        focus = case["focus_node_id"]
        children = _children(context, focus)
        rows: dict[str, list] = {}
        for row in case.get("prior_evidence") or []:
            rows.setdefault(row["dimension"], []).append(row)
        covered: set[str] = set()

        for turn in case["turns"]:
            expected = turn["expected"]
            diagnosis = expected["diagnosis"]
            covered.update(c["node_id"] for c in diagnosis["covered_children"])

            dims = diagnosis["dimensions"]
            # 动作由代码选：稳定值（含本轮）+ 本轮更新覆盖 + 术语问题
            rows_with_turn = {key: list(items) for key, items in rows.items()}
            for dim, spec in dims.items():
                rows_with_turn.setdefault(dim, []).append(
                    {"dimension": dim, "score": spec["score_in"][0]}
                )
            stable_after = rubric.stable_scores(rows_with_turn)
            outcomes = set()
            for combo in itertools.product(*[spec["score_in"] for spec in dims.values()]):
                action_scores = dict(stable_after)
                for (dim, _), value in zip(dims.items(), combo):
                    action_scores[dim] = value
                outcomes.add(
                    rubric.select_action(
                        action_scores, [{}] * diagnosis["term_issues_min"], []
                    )
                )
            assert len(outcomes) == 1, f"{case['id']} 动作不唯一"
            assert (expected["action"], expected["focus_dimension"]) == outcomes.pop(), case["id"]

            ambiguous = any(len(spec["score_in"]) != 1 for spec in dims.values())
            if ambiguous:
                continue
            for dim, spec in dims.items():
                rows.setdefault(dim, []).append({"dimension": dim, "score": spec["score_in"][0]})

            coverage = rubric.coverage_ratio(children, covered)
            state = rubric.node_state(rows, coverage)
            stable = state["dimensions"]
            want = expected["state"]

            assert want["coverage"] == coverage, case["id"]
            assert set(want["stable_scores"]) == {
                dim for dim in rubric.DIMENSION_KEYS if stable[dim] is not None
            }, case["id"]
            for dim, value in want["stable_scores"].items():
                if isinstance(value, list):
                    assert stable[dim] in value, f"{case['id']} {dim}"
                else:
                    assert stable[dim] == value, f"{case['id']} {dim}"

            assert want["ready"] == rubric.is_ready(stable), case["id"]
            assert want["graph_write"] == (state["score"] is not None), case["id"]
            if state["score"] is not None:
                assert state["score"] in _scores_of(want["graph_score"]), case["id"]
