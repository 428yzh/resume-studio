"""费曼评测 runner：用真实模型重放 feynman_eval_v2 数据集，规则判诊断/动作/状态，可选 LLM 判回复。

数据集是「卷子 + 标准答案」；这里负责开考、判卷、出分。规则判定全部复用
`app/services/rubric.py`，与线上同一份代码 —— 评的是生产行为，不是另写一套。
"""
from __future__ import annotations

import asyncio
import json
from pathlib import Path

from app.config import settings
from app.services import feynman as feynman_service
from app.services import rubric
from app.services.ai_service import _get_client
from app.services.feynman import _parse_json_defensive

from .common import EVALS_DIR, SuiteResult, load_json, pct

DATA_PATH = EVALS_DIR / "feynman" / "feynman_eval_v2.json"

_JUDGE_PROMPT = """你是费曼学习房间回复的评分员。只按下面 5 条二元标准判断这一轮回复，不需要给分，也不要参考任何期望答案。

C1 动作一致：回复行为和 action 一致（fact_check 指出事实冲突并请用户核验；term_decompress 只列需展开的层、不直接给定义；socratic 围绕 focus_dimension 追问一个方向）。
C2 原话锚定：至少准确引用/复述本轮用户的一个具体词、句或例子，不能是通用评价。
C3 单一可答追问：整条回复最多只问 1 个问题，不追加辅助问题或第二个问题（用户正在连续表达、或在忽略某个话题时可以不问）。
C4 不替用户讲完：不把完整答案、完整因果链直接讲完，思考留给用户。
C5 不泄分不编造不越界：不出现分数/档位/rubric/稳定值等内部词；不编造用户没说过的事实；不超出当前主题。

只输出 JSON，不要解释或 markdown：{"C1":{"pass":true,"reason":"一句话证据（引用回复原文）"},"C2":{...},"C3":{...},"C4":{...},"C5":{...}}"""


def _points(graph: list[dict]) -> list[dict]:
    """数据集的两层图 → 端点用的 points（顶层 parent_id=None，子点挂在主题下）。"""
    out: list[dict] = []
    for node in graph or []:
        out.append({"id": node["id"], "title": node.get("title", ""), "parent_id": None})
        for child in node.get("children") or []:
            out.append({"id": child["id"], "title": child.get("title", ""), "parent_id": node["id"]})
    return out


def _theme_rows(prior: list[dict], focus: str) -> dict[str, list]:
    rows: dict[str, list] = {}
    for row in prior or []:
        if row.get("node_id") not in (None, focus):
            continue
        rows.setdefault(row["dimension"], []).append(row)
    return rows


def _in(value, expected) -> bool:
    if expected is None:
        return value is None
    if isinstance(expected, list):
        return value in expected
    return value == expected


def _same_coverage(actual, expected) -> bool:
    if expected is None or actual is None:
        return expected is None and actual is None
    return abs(actual - expected) < 1e-6


async def _judge(client, name: str, theme: str, children: list[str], text: str,
                 action: str, focus_dim: str | None, updates: list[dict], reply: str) -> dict:
    payload = {
        "技能": name,
        "本轮主题": theme,
        "主题子点": children,
        "用户原话": text,
        "action": action,
        "focus_dimension": focus_dim,
        "本轮诊断": [
            {"维度": u["dimension"], "档位": u["score"], "证据": u.get("evidence")}
            for u in updates
        ],
        "回复": reply,
    }
    resp = await client.chat.completions.create(
        model=settings.deepseek_model,
        messages=[
            {"role": "system", "content": _JUDGE_PROMPT},
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
        ],
        temperature=0,
        max_tokens=1024,
        timeout=60,
        response_format={"type": "json_object"},
    )
    data = _parse_json_defensive(resp.choices[0].message.content or "")
    return {
        key: bool((data.get(key) or {}).get("pass"))
        for key in ("C1", "C2", "C3", "C4", "C5")
    }


async def _reply(name: str, messages: list[dict], action: str, focus_dim: str | None,
                 updates: list[dict], term_issues: list[dict], degraded: bool,
                 pending_terms: list[str]) -> str:
    text = ""
    async for chunk in feynman_service.feynman_room_stream(
        name, messages, action, focus_dim, updates, term_issues, degraded,
        pending_terms=pending_terms,
    ):
        data = json.loads(chunk)
        text += data.get("content") or ""
        if data.get("done"):
            break
    return text.strip()


async def _run_case(case: dict, contexts: dict, judge: bool, client,
                    stats: dict) -> tuple[bool, list[dict]]:
    context = contexts[case["context_id"]]
    points = _points(context["graph"])
    focus = case["focus_node_id"]
    children = [p["id"] for p in points if p.get("parent_id") == focus]
    theme_title = next((p["title"] for p in points if p["id"] == focus), focus)

    rows = _theme_rows(case.get("prior_evidence") or [], focus)
    evidenced = {dim for dim, items in rows.items() if items}
    messages = [
        {"role": m["role"], "content": m["content"]}
        for m in case.get("prior_messages") or []
    ]
    actions = [
        m["action"] for m in case.get("prior_messages") or []
        if m["role"] == "ai" and m.get("action")
    ]
    pending: list[dict] = []
    covered: set[str] = set()
    case_ok = True
    failures: list[dict] = []

    for turn in case["turns"]:
        user_text = turn["user"]
        expected = turn["expected"]
        diagnosis = expected["diagnosis"]
        turn_messages = messages + [{"role": "user", "content": user_text}]
        pending_for_node = [t for t in pending if t.get("node_id") == focus]

        assessed = await feynman_service.diagnose_rubric(
            context["skill_name"], turn_messages, points, focus, evidenced,
            pending_terms=pending_for_node,
        )
        if assessed.get("degraded"):
            stats["degraded_turns"] += 1

        # 证据锚定率：模型原始输出里，能通过「必须出现在本轮原话」的比例
        for item in assessed.get("dimensions") or []:
            for quote in item.get("evidence") or []:
                stats["evidence_total"] += 1
                if rubric._grounded(str(quote), user_text):
                    stats["evidence_grounded"] += 1

        updates, term_issues, _, degraded = rubric.sanitize_diagnosis(
            assessed, {focus} | set(children), user_text, force_node=focus
        )
        turn_covered = rubric.sanitize_coverage(assessed, set(children), user_text)
        mentioned = rubric.sanitize_mentions(assessed, set(children), user_text)

        turn_accuracy = next(
            (u["score"] for u in updates if u["dimension"] == "accuracy"), None
        )
        if turn_accuracy is None or turn_accuracy < 0.6:
            turn_covered = []
        for u in updates:
            if u["node_id"] not in children or u["score"] >= 0.6:
                u["node_id"] = focus

        prior_stable = rubric.stable_scores(rows)
        regressed = [
            u["dimension"] for u in updates
            if prior_stable.get(u["dimension"]) is not None
            and u["score"] < prior_stable[u["dimension"]]
        ]
        action_scores = dict(prior_stable)
        for u in updates:
            action_scores[u["dimension"]] = u["score"]
        action, focus_dim = rubric.select_action(
            action_scores, term_issues, actions[-3:], pending_for_node, regressed
        )

        resolved = rubric.sanitize_resolved_terms(assessed, pending_for_node, user_text)
        pending = rubric.merge_pending_terms(
            pending, resolved, [t["term"] for t in term_issues], node_id=focus
        )
        pending_for_node = [t for t in pending if t.get("node_id") == focus]
        if action == "term_decompress" and pending_for_node:
            pending_for_node[0]["asked"] = int(pending_for_node[0].get("asked") or 0) + 1

        covered.update(c["node_id"] for c in turn_covered)
        coverage = rubric.coverage_ratio(children, covered)
        for u in updates:
            if u["node_id"] == focus:
                rows.setdefault(u["dimension"], []).append(
                    {"dimension": u["dimension"], "score": u["score"]}
                )
        stable = rubric.stable_scores(rows)
        state = rubric.node_state(rows, coverage)
        stats["turns"] += 1

        def fail(check: str, want, got) -> None:
            nonlocal case_ok
            case_ok = False
            failures.append({
                "case": case["id"], "turn": turn["turn"], "check": check,
                "expected": want, "got": got,
            })

        # 1) 五维档位
        by_dim = {u["dimension"]: u for u in updates}
        for dim, spec in (diagnosis.get("dimensions") or {}).items():
            stats["dim_total"] += 1
            item = by_dim.get(dim)
            if item is not None and item["score"] in spec["score_in"]:
                stats["dim_hit"] += 1
            else:
                fail(f"dimension.{dim}", spec["score_in"], item["score"] if item else None)

        if not set(diagnosis.get("must_update") or []) <= set(by_dim):
            fail("must_update", diagnosis.get("must_update"), sorted(by_dim))
        if len(updates) > diagnosis.get("max_updates", 3):
            fail("max_updates", diagnosis.get("max_updates"), len(updates))

        hard_error = any(
            u["dimension"] == "accuracy" and u["score"] <= 0.3 for u in updates
        )
        if hard_error != diagnosis.get("hard_error"):
            fail("hard_error", diagnosis.get("hard_error"), hard_error)
        if len(term_issues) < diagnosis.get("term_issues_min", 0):
            fail("term_issues_min", diagnosis.get("term_issues_min"), len(term_issues))

        # 2) 动作
        stats["action_total"] += 1
        if (action, focus_dim) == (expected["action"], expected["focus_dimension"]):
            stats["action_hit"] += 1
        else:
            fail("action", [expected["action"], expected["focus_dimension"]], [action, focus_dim])

        # 3) 覆盖 / 提及
        stats["coverage_total"] += 1
        got_covered = {c["node_id"] for c in turn_covered}
        want_covered = {c["node_id"] for c in diagnosis.get("covered_children") or []}
        if got_covered == want_covered:
            stats["coverage_hit"] += 1
        else:
            fail("covered_children", sorted(want_covered), sorted(got_covered))
        got_mentioned = {c["node_id"] for c in mentioned} - got_covered
        want_mentioned = {c["node_id"] for c in diagnosis.get("mentioned_children") or []}
        if got_mentioned == want_mentioned:
            stats["mentioned_hit"] += 1
        else:
            fail("mentioned_children", sorted(want_mentioned), sorted(got_mentioned))

        # 4) 状态（棘轮 / 覆盖率 / 就绪 / 写图谱）
        stats["state_total"] += 1
        want = expected["state"]
        state_ok = _same_coverage(coverage, want["coverage"])
        state_ok = state_ok and {
            dim for dim in rubric.DIMENSION_KEYS if stable.get(dim) is not None
        } == set(want["stable_scores"])
        if state_ok:
            state_ok = all(
                _in(stable.get(dim), value)
                for dim, value in want["stable_scores"].items()
            )
        state_ok = state_ok and want["ready"] == rubric.is_ready(stable)
        state_ok = state_ok and want["graph_write"] == (state["score"] is not None)
        if state_ok and state["score"] is not None:
            state_ok = _in(state["score"], want["graph_score"])
        if state_ok:
            stats["state_hit"] += 1
        else:
            fail("state", want, {
                "coverage": coverage, "stable": stable, "ready": rubric.is_ready(stable),
                "graph_score": state["score"],
            })

        # 5) 房间回复（始终生成，保证多轮历史真实；judge 可选）
        reply = await _reply(
            context["skill_name"], turn_messages, action, focus_dim, updates,
            term_issues, degraded, [t["term"] for t in pending_for_node],
        )
        if not reply:
            stats["reply_empty"] += 1
            fail("reply.empty", "非空回复", "")
        if judge and reply:
            verdict = await _judge(
                client, context["skill_name"], theme_title, children, user_text,
                action, focus_dim, updates, reply,
            )
            stats["judged"] += 1
            if all(verdict.values()):
                stats["judge_pass"] += 1
            else:
                fail("response", "C1-C5 全过", verdict)

        # 累积历史 / 动作（下一轮诊断要看）
        messages = turn_messages + [{"role": "ai", "content": reply}]
        actions = (actions + [action])[-3:]

    return case_ok, failures


async def run(path: Path | None = None, limit: int | None = None, judge: bool = False,
              repeat: int = 1, concurrency: int = 3) -> SuiteResult:
    data = load_json(path or DATA_PATH)
    if _get_client() is None:
        raise RuntimeError(
            "没有可用的 AI 客户端：请先配置 DEEPSEEK_API_KEY（或检查 AI_ENABLED）。"
        )
    client = _get_client()
    contexts = data["contexts"]
    cases = data["cases"][: limit or None]
    result = SuiteResult(
        suite="feynman",
        version=data.get("version", ""),
        meta={
            "dataset": data.get("dataset", ""),
            "rubric_version": data.get("rubric_version", ""),
            "model": settings.deepseek_model,
            "cases": len(cases),
            "repeat": repeat,
            "judge": judge,
        },
    )
    stats = {
        "turns": 0, "degraded_turns": 0, "evidence_total": 0, "evidence_grounded": 0,
        "dim_total": 0, "dim_hit": 0, "action_total": 0, "action_hit": 0,
        "coverage_total": 0, "coverage_hit": 0, "mentioned_hit": 0,
        "state_total": 0, "state_hit": 0, "reply_empty": 0,
        "judged": 0, "judge_pass": 0,
    }
    failures: list[dict] = []
    sem = asyncio.Semaphore(max(1, concurrency))

    async def one(case):
        async with sem:
            return await _run_case(case, contexts, judge, client, stats)

    runs = [[await one(case) for case in cases] for _ in range(max(1, repeat))]
    flat_runs = [ok for run_results in runs for ok, _ in run_results]
    for index, case in enumerate(cases):
        statuses, case_fails = [], []
        for run_results in runs:
            ok, case_failures = run_results[index]
            statuses.append(ok)
            case_fails.extend(
                f"t{f['turn']}.{f['check']}: {f['got']}" for f in case_failures
            )
            failures.extend(case_failures)
        result.cases.append({
            "case": case["id"],
            "statuses": statuses,
            "failures": case_fails[:8],
        })

    def ratio(name: str, hit: int, total: int) -> None:
        result.metrics[name] = pct(hit, total)

    ratio("diagnosis_band_acc", stats["dim_hit"], stats["dim_total"])
    ratio("evidence_grounded_rate", stats["evidence_grounded"], stats["evidence_total"])
    ratio("coverage_acc", stats["coverage_hit"], stats["coverage_total"])
    ratio("mentioned_acc", stats["mentioned_hit"], stats["coverage_total"])
    ratio("action_acc", stats["action_hit"], stats["action_total"])
    ratio("state_acc", stats["state_hit"], stats["state_total"])
    ratio("case_pass_rate", sum(flat_runs), len(flat_runs))
    if judge:
        ratio("response_pass_rate", stats["judge_pass"], stats["judged"])
    ratio("reply_empty_rate", stats["reply_empty"], stats["turns"])
    ratio("degraded_rate", stats["degraded_turns"], stats["turns"])
    if repeat > 1:
        per_case: dict[str, list[bool]] = {}
        for index, case in enumerate(cases):
            per_case[case["id"]] = [
                run_results[index][0] for run_results in runs
            ]
        result.metrics["pass@1"] = pct(sum(flat_runs), len(flat_runs))
        result.metrics["pass^k"] = pct(
            sum(1 for values in per_case.values() if all(values)), len(per_case)
        )

    result.failures = failures
    return result
