"""费曼五维 rubric（2026-10-31，2026-11-02 简化为「主题 × 覆盖」）

五维：准确性 / 无术语简化 / 因果结构 / 边界与反例 / 迁移举例。
每维只认四档：0 / 0.3 / 0.6 / 0.9（1.0 留给「无懈可击」，不参与日常评分）。

**只有第二层主题（图谱顶层节点）参与评分**。第三层子点是覆盖清单：
未涉及 / 提及 / 覆盖三态；只有「覆盖」计入覆盖率，提及只作提示、不打分。
「覆盖」= 准确性 ≥0.6 且至少有一句解释性内容（定义 / 机制 / 例子三者有其一）。
五维齐全后：

    第二层得分 = 准确性档位分 − min(10, 其余四维扣分之和)
    节点分 = round(第二层得分 × max(覆盖率, 0.75))

扣分档：0.9 → 0，0.6 → 4，0.3 → 8，0 → 10。没有子点的主题覆盖率按 100% 算。
**无术语简化是劣化指标**：默认 0.9，只有出现未解释的术语时才扣分；
没有这一维证据时按 0.9 计，也不作为追问目标。
五维没齐不出分；准确性硬错误仍用于选动作（事实核验），但不再提前写图谱分。

稳定值采用「宽容棘轮」：
- 第一次出现的分数直接成为稳定值；
- 升级立即生效；
- 降级先挂起一次；下一次这一维仍然低于稳定值，才确认降级；
- **确认时用保级回答那一次的档位作为最终值**（讲回 0.6 就落 0.6，讲成 0.3 就落 0.3）；
- 本轮没有更新这一维，不算「断了」，挂起继续保留。
"""
from __future__ import annotations

RUBRIC_VERSION = "rubric_v2.1"

BAND_SCORES = (0.0, 0.3, 0.6, 0.9)
_BAND_POINTS = {0.0: 0, 0.3: 30, 0.6: 60, 0.9: 90}

# 其余四维的扣分表；准确性走「档位分 × 覆盖率」不扣分。总和封顶 10 分
_DEDUCTION_POINTS = {0.0: 10, 0.3: 8, 0.6: 4, 0.9: 0}
MAX_DEDUCTION = 10

# 劣化指标：默认满分，只有出现未解释的术语时才扣分。
# 缺失证据按 0.9 计，也不因为「没测过」去追问它。
DEGRADATION_DIMENSIONS = ("simplification",)
DEGRADATION_DEFAULT = 0.9

# 覆盖率乘数下限：讲清的子点少最多打 75 折，不把第二层得分直接压到 0
COVERAGE_MULTIPLIER_FLOOR = 0.75

# 术语队列：FIFO，每轮只问队首；同一个术语最多问两次，问不动就放掉，不把房间卡死
PENDING_TERMS_LIMIT = 5
PENDING_TERM_MAX_ASKS = 2

DIMENSIONS = (
    {
        "key": "accuracy",
        "label": "准确性",
        "definition": "概念、机制、因果与事实是否正确，有没有自相矛盾。",
        "bands": (
            {"score": 0.0, "label": "明显错误", "description": "核心事实讲错，或概念被反向使用，后面的解释建立在错误前提上。"},
            {"score": 0.3, "label": "有硬伤", "description": "大方向对，但关键事实或机制有明显错误，或前后自相矛盾。"},
            {"score": 0.6, "label": "基本正确", "description": "主要事实正确，有含糊或不够精确之处，但没有硬错误。"},
            {"score": 0.9, "label": "准确", "description": "事实、机制、因果都准确；只允许无伤大雅的措辞不严谨。"},
        ),
    },
    {
        "key": "simplification",
        "label": "无术语简化",
        "definition": "能不能用日常语言讲清，而不是堆术语、用术语解释术语。",
        "bands": (
            {"score": 0.0, "label": "术语堆砌", "description": "几乎全是术语，像在背定义，听不出任何日常含义。"},
            {"score": 0.3, "label": "术语密度高", "description": "关键术语没有解释，或反复用同一个术语解释它自己。"},
            {"score": 0.6, "label": "有解释", "description": "关键术语有解释，但仍有没展开的术语，或解释里又夹了生词。"},
            {"score": 0.9, "label": "讲人话", "description": "全程能用日常语言讲清；术语出现时会随手解释，不靠名词撑场面。"},
        ),
    },
    {
        "key": "causality",
        "label": "因果结构",
        "definition": "有没有讲清「为什么」，环节之间能不能接上，而不是罗列结论。",
        "bands": (
            {"score": 0.0, "label": "罗列结论", "description": "只有结论或名词，没有因果，听不出为什么。"},
            {"score": 0.3, "label": "缺关键环节", "description": "有因果链，但缺关键一环、顺序混乱，或前后接不上。"},
            {"score": 0.6, "label": "主链完整", "description": "主要因果链完整，个别衔接仍含糊。"},
            {"score": 0.9, "label": "链条清楚", "description": "因果链完整，能说明为什么，前后环节衔接清楚。"},
        ),
    },
    {
        "key": "boundary",
        "label": "边界与反例",
        "definition": "有没有说明适用条件、失败场景或反例，而不是把结论说成无条件成立。",
        "bands": (
            {"score": 0.0, "label": "无条件结论", "description": "把结论说成任何情况都成立，完全没提边界。"},
            {"score": 0.3, "label": "边界缺失", "description": "没提边界或反例，或把适用条件明显用错。"},
            {"score": 0.6, "label": "提到但不完整", "description": "提到部分边界或反例，但没有说清在什么条件下失效。"},
            {"score": 0.9, "label": "边界清楚", "description": "主动说明适用条件、失败场景或反例，并能解释为什么。"},
        ),
    },
    {
        "key": "transfer",
        "label": "迁移举例",
        "definition": "能不能用一个贴切例子讲清，并迁移到新场景，而不是复述术语。",
        "bands": (
            {"score": 0.0, "label": "没有例子", "description": "只有抽象说法，没有任何例子或类比。"},
            {"score": 0.3, "label": "例子脱节", "description": "有例子但与概念对不上，或例子只是把术语换了个说法。"},
            {"score": 0.6, "label": "例子贴切", "description": "有一个贴切例子，但还没有迁移到新场景。"},
            {"score": 0.9, "label": "能迁移", "description": "能把概念迁移到新场景或类比，并说明对应关系。"},
        ),
    },
)

DIMENSION_KEYS = tuple(d["key"] for d in DIMENSIONS)
_DIMENSION_LABELS = {d["key"]: d["label"] for d in DIMENSIONS}

ACTIONS = ("fact_check", "term_decompress", "socratic")
ACTION_LABELS = {
    "fact_check": "事实核验",
    "term_decompress": "术语解压",
    "socratic": "追问",
}

# 最多连续两次事实核验；术语解压一轮只做一次；单轮最多更新 3 维
MAX_DIMENSIONS_PER_TURN = 3
MAX_FACT_CHECKS = 2


def dimension_label(key: str) -> str:
    return _DIMENSION_LABELS.get(key, key)


def band_of(score) -> float | None:
    """只接受四档，返回规范化的 float；0.5 / 1.0 / 字符串一律 None。"""
    if isinstance(score, bool):
        return None
    try:
        value = float(score)
    except (TypeError, ValueError):
        return None
    for band in BAND_SCORES:
        if abs(value - band) < 1e-9:
            return band
    return None


def band_label(key: str, score: float | None) -> str:
    if score is None:
        return "未评"
    for d in DIMENSIONS:
        if d["key"] == key:
            for b in d["bands"]:
                if abs(b["score"] - score) < 1e-9:
                    return b["label"]
    return ""


def rubric_text() -> str:
    """给诊断器的 rubric 表格（只在这一处拼，改描述只改 DIMENSIONS）。"""
    lines = []
    for d in DIMENSIONS:
        lines.append(f"- {d['key']}（{d['label']}）：{d['definition']}")
        for b in d["bands"]:
            lines.append(f"    {b['score']} {b['label']}：{b['description']}")
    return "\n".join(lines)


def _value_of(row) -> float | None:
    """证据行可以是 ORM 对象，也可以是测试里的 dict。"""
    raw = row.get("score") if isinstance(row, dict) else getattr(row, "score", None)
    return band_of(raw)


def stable_score(rows) -> float | None:
    """一串按时间排好的单维证据 → 稳定值（升级立即、降级挂起一次）。

    第一次低分只挂起；下一次这一维仍然低，才用**保级回答那一次**的档位落定。
    """
    stable: float | None = None
    pending_down: float | None = None
    for row in rows:
        score = _value_of(row)
        if score is None:
            continue
        if stable is None:
            stable = score
            pending_down = None
        elif score > stable:
            stable = score
            pending_down = None
        elif score < stable:
            if pending_down is not None:
                stable = score
                pending_down = None
            else:
                pending_down = score
        else:
            pending_down = None
    return stable


def stable_scores(rows_by_dimension: dict[str, list]) -> dict[str, float | None]:
    return {key: stable_score(rows_by_dimension.get(key) or []) for key in DIMENSION_KEYS}


def coverage_ratio(child_ids: list[str], covered_ids) -> float | None:
    """主题的覆盖率。None = 这个主题没有子点（按 100% 算，不拖分）。"""
    ids = [c for c in child_ids if c]
    if not ids:
        return None
    covered = set(covered_ids or ())
    return len(set(ids) & covered) / len(ids)


def with_degradation_default(stable: dict[str, float | None]) -> dict[str, float | None]:
    """劣化指标没有证据时按满分算（无术语简化默认 0.9）。"""
    out = dict(stable)
    for key in DEGRADATION_DIMENSIONS:
        if out.get(key) is None:
            out[key] = DEGRADATION_DEFAULT
    return out


def node_state(rows_by_dimension: dict[str, list], coverage: float | None = None) -> dict:
    """一个主题的五维稳定值 → 掌握分。None = 五维没齐，不写图谱。

    coverage 是该主题第三层子点的覆盖率（0–1）；None = 没有子点，按 1.0 算。
    无术语简化缺失时按 0.9 计（劣化指标），不算「五维没齐」。
    """
    stable = stable_scores(rows_by_dimension)
    effective = with_degradation_default(stable)
    accuracy = effective.get("accuracy")
    complete = all(v is not None for v in effective.values())
    hard_error = accuracy is not None and accuracy <= 0.3

    if not complete:
        score = None
    else:
        cov = 1.0 if coverage is None else max(0.0, min(1.0, coverage))
        multiplier = max(cov, COVERAGE_MULTIPLIER_FLOOR)
        deduction = sum(
            _DEDUCTION_POINTS[effective[key]]
            for key in DIMENSION_KEYS
            if key != "accuracy"
        )
        base = _BAND_POINTS[accuracy] - min(MAX_DEDUCTION, deduction)
        score = max(0, round(base * multiplier))

    return {
        "dimensions": stable,
        "effective": effective,
        "score": score,
        "complete": complete,
        "hard_error": hard_error,
    }


def state_summary(rows) -> dict:
    """房间级五维现状（前端右栏/图谱下方展示；稳定值算法只在这里，前端不复制）。"""
    by_dim: dict[str, list] = {}
    for row in rows:
        dim = row.get("dimension") if isinstance(row, dict) else getattr(row, "dimension", "")
        if dim in DIMENSION_KEYS:
            by_dim.setdefault(dim, []).append(row)

    stable = stable_scores(by_dim)
    effective = with_degradation_default(stable)
    latest = {}
    count = {}
    for key in DIMENSION_KEYS:
        items = by_dim.get(key) or []
        count[key] = len(items)
        latest[key] = _value_of(items[-1]) if items else None

    return {
        "dimensions": {
            key: {
                "stable": stable[key],
                "latest": latest[key],
                "count": count[key],
                "effective": effective[key],
            }
            for key in DIMENSION_KEYS
        },
        "ready": is_ready(stable),
    }


def is_ready(stable: dict[str, float | None]) -> bool:
    """所有非劣化维度都有稳定值 = 可出分。

    无术语简化是劣化指标，缺失时按 0.9 计，不挡出分。
    分数高低仍由 node_state 的公式决定，不看门槛。
    """
    return all(
        stable.get(key) is not None
        for key in DIMENSION_KEYS
        if key not in DEGRADATION_DIMENSIONS
    )


def _clean_list(value, limit: int = 3) -> list[str]:
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        return []
    out = []
    for item in value:
        text = str(item).strip()
        if text:
            out.append(text[:300])
        if len(out) >= limit:
            break
    return out


def _grounded(quote: str, text: str) -> bool:
    """证据必须是本轮用户原话（忽略空白差异）。防模型把「大意」写成引号。"""
    q = " ".join(quote.split())
    t = " ".join((text or "").split())
    return bool(q) and q in t


def sanitize_diagnosis(
    raw: dict,
    allowed_nodes: set[str],
    latest_text: str,
    force_node: str | None = None,
) -> tuple[list[dict], list[dict], str | None, bool]:
    """清洗诊断器输出。

    返回 (updates, term_issues, node_id, degraded)。
    - 每维必须有本轮用户原话证据，否则这一维直接丢掉；
    - 分数只认 0/0.3/0.6/0.9；
    - 每条更新的 node_id 只认点单里的 id（主题或第三层子点），编的退回 force_node；
    - 单轮最多 3 维。
    """
    if not isinstance(raw, dict):
        return [], [], None, True
    degraded = bool(raw.get("degraded"))
    dimensions = raw.get("dimensions")
    if not isinstance(dimensions, list):
        dimensions = []

    node_id = force_node
    if node_id is None:
        candidate = raw.get("node_id")
        node_id = candidate if isinstance(candidate, str) and candidate in allowed_nodes else None

    updates: list[dict] = []
    seen: set[str] = set()
    for item in dimensions:
        if not isinstance(item, dict):
            continue
        dim = item.get("dimension") or item.get("key")
        if dim not in DIMENSION_KEYS or dim in seen:
            continue
        score = band_of(item.get("score"))
        evidence = _clean_list(item.get("evidence"), limit=2)
        # 至少一句原话，且确实出现在本轮讲解里
        evidence = [q for q in evidence if _grounded(q, latest_text)]
        if score is None or not evidence:
            continue
        item_node = item.get("node_id")
        if not (isinstance(item_node, str) and item_node in allowed_nodes):
            item_node = force_node
        confidence = item.get("confidence")
        if confidence not in ("high", "medium", "low"):
            confidence = "medium"
        updates.append({
            "dimension": dim,
            "score": score,
            "evidence": evidence,
            "judge_reason": str(item.get("judge_reason") or "").strip()[:300],
            "missing": _clean_list(item.get("missing")),
            "follow_up": _clean_list(item.get("follow_up")),
            "summary": str(item.get("summary") or "").strip()[:40],
            "confidence": confidence,
            "node_id": item_node,
        })
        seen.add(dim)
        if len(updates) >= MAX_DIMENSIONS_PER_TURN:
            break

    term_issues = []
    for item in raw.get("term_issues") or []:
        if isinstance(item, str):
            term = item.strip()
            if term:
                term_issues.append({"term": term, "layers": [], "reason": ""})
        elif isinstance(item, dict):
            term = str(item.get("term") or "").strip()
            if term:
                term_issues.append({
                    "term": term[:80],
                    "layers": _clean_list(item.get("layers")),
                    "reason": str(item.get("reason") or "").strip()[:200],
                })
        if len(term_issues) >= 3:
            break

    return updates, term_issues, node_id, degraded


def _sanitize_child_list(
    raw: dict,
    key: str,
    allowed_children: set[str],
    latest_text: str,
) -> list[dict]:
    """清洗诊断器的子点状态：只认本轮主题的直接子点，每条必须有用户原话。"""
    if not isinstance(raw, dict):
        return []
    items = raw.get(key)
    if not isinstance(items, list):
        return []

    out: list[dict] = []
    seen: set[str] = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        node_id = item.get("node_id")
        if node_id not in allowed_children or node_id in seen:
            continue
        evidence = _clean_list(item.get("evidence"), limit=2)
        evidence = [q for q in evidence if _grounded(q, latest_text)]
        if not evidence:
            continue
        out.append({"node_id": node_id, "evidence": evidence})
        seen.add(node_id)
    return out


def sanitize_coverage(
    raw: dict,
    allowed_children: set[str],
    latest_text: str,
) -> list[dict]:
    """「覆盖」的子点：准确 ≥0.6 且至少有一句解释性内容（定义/机制/例子）。"""
    return _sanitize_child_list(raw, "covered_children", allowed_children, latest_text)


def sanitize_mentions(
    raw: dict,
    allowed_children: set[str],
    latest_text: str,
) -> list[dict]:
    """「提及」的子点：只提到名字或一笔带过，不计入覆盖率，只作提示。"""
    return _sanitize_child_list(raw, "mentioned_children", allowed_children, latest_text)


def sanitize_off_topic(
    raw: dict,
    other_topics: set[str],
    focus_node_id: str,
    latest_text: str,
) -> dict | None:
    """用户这轮跑去讲房间里的另一个第二层主题。

    只认房间里存在的其他主题，并且必须附本轮用户原话；拿不准（没给证据 /
    指向所选主题 / 编的 id）一律 None，按正常评分走。
    """
    if not isinstance(raw, dict):
        return None
    item = raw.get("off_topic")
    if not isinstance(item, dict):
        return None
    node_id = item.get("node_id")
    if node_id not in other_topics or node_id == focus_node_id:
        return None
    evidence = _clean_list(item.get("evidence"), limit=2)
    evidence = [q for q in evidence if _grounded(q, latest_text)]
    if not evidence:
        return None
    return {"node_id": node_id, "evidence": evidence}


def sanitize_resolved_terms(
    raw: dict,
    pending_terms: list,
    latest_text: str,
) -> list[str]:
    """诊断器认为「这轮讲清了」的术语：只认队列里的，且必须附本轮原话证据。"""
    if not isinstance(raw, dict):
        return []
    items = raw.get("resolved_terms")
    if not isinstance(items, list):
        return []
    allowed = {
        str(t.get("term") if isinstance(t, dict) else t).strip()
        for t in pending_terms or []
        if t
    }
    out: list[str] = []
    for item in items:
        term = item if isinstance(item, str) else (item.get("term") if isinstance(item, dict) else "")
        term = str(term or "").strip()
        evidence = _clean_list(item.get("evidence") if isinstance(item, dict) else [], limit=2)
        evidence = [q for q in evidence if _grounded(q, latest_text)]
        if term in allowed and evidence and term not in out:
            out.append(term)
    return out


def merge_pending_terms(
    pending_terms: list,
    resolved: list[str],
    new_terms: list[str],
    node_id: str | None = None,
    limit: int = PENDING_TERMS_LIMIT,
) -> list[dict]:
    """术语队列：先出队讲清的，再按顺序追加新术语，队首先问。

    asked 统计这个术语已经被问过几次；到上限仍没讲清的直接放掉，
    否则用户一直不回答就会永远卡在术语解压上。
    """
    resolved_set = set(resolved or ())
    out: list[dict] = []
    seen: set[str] = set()
    for item in pending_terms or ():
        if isinstance(item, dict):
            term = str(item.get("term") or "").strip()
            asked = int(item.get("asked") or 0)
        else:
            term = str(item or "").strip()
            asked = 0
        if not term or term in seen or term in resolved_set:
            continue
        if asked >= PENDING_TERM_MAX_ASKS:
            continue
        out.append({
            "term": term,
            "node_id": item.get("node_id") if isinstance(item, dict) else node_id,
            "asked": asked,
        })
        seen.add(term)
    for raw_term in new_terms or ():
        term = str(raw_term or "").strip()
        if not term or term in seen or term in resolved_set:
            continue
        out.append({"term": term, "node_id": node_id, "asked": 0})
        seen.add(term)
    return out[:limit]


def select_action(
    stable: dict[str, float | None],
    term_issues: list[dict],
    last_actions: list[str],
    pending_terms: list[dict] | None = None,
    regressed: list[str] | None = None,
) -> tuple[str, str | None]:
    """代码决定本轮动作：硬错误 → 事实核验；术语有问题 → 术语解压；否则追问。

    追问的优先级（2026-11-03，2026-11-05 补降级追问）：
    1. 本轮有维度跌破自己的稳定值（升级立即、降级挂起之前）→ 先追问这一维。
       0.9 → 0.6 也要问：这是「降级追问」，不是靠 <0.6 触发的补短板。
    2. 有维度低于 0.6 → 追最低的那一维（先补短板）
    3. 否则还有非劣化维度没测过 → 追第一个没测的维度（补缺口，别在一维上讲太深）
    4. 非劣化维度都有分 → 追最低的一维（调用方若还有未覆盖子点，会把追问目标换成子点）

    术语解压：本轮有新术语，或队列里还有没讲清的，都算 term_due；
    但上一轮刚做过就换成追问（一轮只做一次），让对话有张有弛。
    无术语简化是劣化指标：缺失时不追它，只有真出现术语问题时才走术语解压。
    调用方传入的是「稳定值 + 本轮更新覆盖」的分数：降级可以挂起，回复不能装没看见。
    regressed 是本轮低于降级前稳定值的维度（调用方算好传进来，没降级就是空）。
    """
    accuracy = stable.get("accuracy")
    simplification = stable.get("simplification")

    recent_fact = 0
    for action in reversed(last_actions):
        if action == "fact_check":
            recent_fact += 1
        else:
            break
    if accuracy is not None and accuracy <= 0.3 and recent_fact < MAX_FACT_CHECKS:
        return "fact_check", "accuracy"

    term_due = (
        bool(term_issues)
        or bool(pending_terms)
        or (simplification is not None and simplification <= 0.3)
    )
    last_action = last_actions[-1] if last_actions else ""
    if term_due and last_action != "term_decompress":
        return "term_decompress", "simplification"

    # 本轮跌破自己的稳定值：先问这一维，0.9 → 0.6 也算（降级追问）
    dropped = [key for key in (regressed or []) if stable.get(key) is not None]
    if dropped:
        return "socratic", min(dropped, key=lambda key: stable[key])

    low = [
        key for key in DIMENSION_KEYS
        if stable.get(key) is not None and stable[key] < 0.6
    ]
    if low:
        return "socratic", min(low, key=lambda key: stable[key])

    missing = [
        key for key in DIMENSION_KEYS
        if key not in DEGRADATION_DIMENSIONS and stable.get(key) is None
    ]
    if missing:
        return "socratic", missing[0]

    scored = [key for key in DIMENSION_KEYS if stable.get(key) is not None]
    if not scored:
        return "socratic", "accuracy"
    return "socratic", min(scored, key=lambda key: stable[key])


def profile_text(rows) -> str:
    """给报告生成器的五维现状。只写有证据的维度，没测的明说。"""
    summary = state_summary(rows)
    lines = []
    for key in DIMENSION_KEYS:
        state = summary["dimensions"][key]
        stable = state["stable"]
        if stable is None:
            if key in DEGRADATION_DIMENSIONS:
                lines.append(f"- {dimension_label(key)}：没有出现未解释的术语（劣化指标按 0.9 计）")
            else:
                lines.append(f"- {dimension_label(key)}：还没有稳定证据")
            continue
        lines.append(
            f"- {dimension_label(key)}：稳定 {stable}（{band_label(key, stable)}），"
            f"最近一次 {state['latest']}，共 {state['count']} 条证据"
        )
    return "\n".join(lines)


def weak_points(rows, limit: int = 6) -> list[str]:
    """稳定值低于 0.6 的维度，进报告薄弱点页。"""
    summary = state_summary(rows)
    out = []
    for key in DIMENSION_KEYS:
        stable = summary["dimensions"][key]["stable"]
        if stable is not None and stable < 0.6:
            out.append(f"{dimension_label(key)}：{band_label(key, stable)}（{stable}）")
    return out[:limit]


def accuracy_problem_note(
    score: float | None, prior: float | None, summary: str = "", detail: str = ""
) -> str | None:
    """准确性 ≤0.6 时，卡点内容 = 一个主题摘要（名词短语）；0.9 不记。

    - `summary` 由诊断器给（8–16 字，如「xlsx 与 HTML 标签结构的区别」）
    - 没有 summary 时退回 `detail`（missing / judge_reason 的第一句，截短）
    - 两者都没有返回 None：只剩分类标签没有信息量，不建项
    """
    score = band_of(score)
    if score is None or score > 0.6:
        return None
    text = (summary or "").strip()[:40]
    if not text:
        text = " ".join((detail or "").split())[:30]
    return text or None
