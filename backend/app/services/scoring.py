"""分数落回知识图谱（2026-11-02 简化：只有第二层主题有分）。

- **顶层节点（第二层主题）**：分来自证据（费曼五维齐后现算 / 题库作答），
  未测是 None，不是 0 —— 也不能摊进平均。
- **第三层子点**：只做覆盖标记（covered），不打分；覆盖率由费曼房间的
  `covered_points` 决定，已经算进主题分（准确性档位 × 覆盖率）。
- **更深的节点**：纯结构，不参与分数与覆盖率。

技能总分 = 有分的顶层主题平均，能逐层拆回去验算。
"""
from typing import Optional

from app.services import rubric

# 证据来源。**2026-11-12 起图谱不再吃答题证据**：出题入口（考一考 / 12 题初测）已全部下线，
# 留着只会把历史数据当成「现在会不会」。`quiz` 仍留在优先级里，只服务老「初测结果页」的
# 单元分（那条链路自己造 quiz 桶，不经过图谱的 _node_evidence）。
# 加新来源：这里加一行 + 写一个折算函数产出 0-100 的分数列表，算分逻辑不用动。
SOURCE_PRIORITY = ("feynman", "quiz")


def compute_scores(
    nodes: list,
    evidence: dict[str, dict[str, list[int]]],
    covered: set[str] | None = None,
) -> dict:
    """evidence: {节点 id: {来源: [每条证据的 0-100 分]}}
    covered: 已被费曼讲解覆盖的第三层子点 id 集合。

    返回 {节点 id: NodeScore}：
      顶层  {"score": int|None, "answered": int, "own": int, "coverage": float|None, "covered": None}
      子点  {"score": None, "answered": 0, "own": 0, "coverage": None, "covered": bool}
    coverage=None 表示这个主题没有子点（按 100% 算）。
    """
    covered = set(covered or ())
    out: dict[str, dict] = {}

    for n in nodes or []:
        if not isinstance(n, dict) or not n.get("id"):
            continue
        nid = n["id"]
        kids = [c for c in (n.get("children") or []) if isinstance(c, dict) and c.get("id")]
        buckets = evidence.get(nid) or {}
        own = sum(len(v) for v in buckets.values() if v)
        score, source = _deepest(buckets)
        out[nid] = {
            "score": score,
            # 分数从哪来：feynman = 掌握度；quiz = 正确率；混合时前端叫参考分
            "source": source,
            "source_count": len(buckets.get(source) or []) if source else 0,
            "answered": own,
            "own": own,
            "coverage": rubric.coverage_ratio([k["id"] for k in kids], covered),
            "covered": None,
        }
        for k in kids:
            kid_id = k["id"]
            out[kid_id] = {
                "score": None,
                "source": None,
                "source_count": 0,
                "answered": 0,
                "own": 0,
                "coverage": None,
                "covered": kid_id in covered,
            }

    return out


def _deepest(buckets: dict) -> tuple[Optional[int], Optional[str]]:
    """同一来源内取平均；跨来源取优先级最高的那条。全空 → (None, None)。"""
    for src in SOURCE_PRIORITY:
        vals = [v for v in (buckets.get(src) or []) if isinstance(v, (int, float))]
        if vals:
            return round(sum(vals) / len(vals)), src
    return None, None
