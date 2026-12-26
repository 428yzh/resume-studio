"""评测套件公共设施：加载数据集、记分、写报告。

只依赖标准库。报告同时写 Markdown（给人看）和 JSON（给 CI / 对比用）。
"""
from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from pathlib import Path

EVALS_DIR = Path(__file__).resolve().parents[2] / "tests" / "evals"
REPORTS_DIR = EVALS_DIR / "reports"


def load_json(path: Path) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def pct(hit: int, total: int) -> float:
    return round(hit / total, 4) if total else 0.0


@dataclass
class SuiteResult:
    suite: str
    version: str = ""
    metrics: dict[str, float] = field(default_factory=dict)
    failures: list[dict] = field(default_factory=list)
    meta: dict = field(default_factory=dict)
    # 逐用例结果：[{case, statuses: [bool...]（每次运行一格）, failures: [str...]}]
    cases: list[dict] = field(default_factory=list)

    def below(self, thresholds: dict[str, float]) -> dict[str, float]:
        """返回没达标的指标（{metric: 实际值}）。阈值按前缀匹配指标名。"""
        bad = {}
        for prefix, want in (thresholds or {}).items():
            for name, value in self.metrics.items():
                if name == prefix or name.startswith(prefix):
                    if value < want:
                        bad[name] = value
        return bad

    def to_dict(self) -> dict:
        return {
            "suite": self.suite,
            "version": self.version,
            "generated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            "metrics": self.metrics,
            "failures": self.failures,
            "cases": self.cases,
            "meta": self.meta,
        }


def write_report(result: SuiteResult, out_dir: Path | None = None) -> Path:
    out = Path(out_dir or REPORTS_DIR)
    out.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    base = out / f"{result.suite}-{stamp}"

    (base.with_suffix(".json")).write_text(
        json.dumps(result.to_dict(), ensure_ascii=False, indent=2), encoding="utf-8"
    )

    lines = [
        f"# 评测报告 · {result.suite}",
        "",
        f"- 生成时间：{time.strftime('%Y-%m-%d %H:%M:%S')}",
        f"- 版本：{result.version or '-'}",
    ]
    for key, value in (result.meta or {}).items():
        lines.append(f"- {key}：{value}")
    lines += ["", "## 指标", "", "| 指标 | 值 |", "|---|---|"]
    for name, value in sorted(result.metrics.items()):
        lines.append(f"| {name} | {value:.2%} |" if value <= 1 else f"| {name} | {value} |")

    if result.cases:
        lines += ["", "## 逐用例结果", "", "| Case | 结果 | 失败项 |", "|---|---|---|"]
        for row in result.cases:
            marks = " ".join("✅" if ok else "❌" for ok in row.get("statuses") or [])
            fails = "；".join(row.get("failures") or []) or "-"
            lines.append(f"| {row['case']} | {marks} | {_short(fails, 200)} |")

    lines += ["", f"## 失败明细（{len(result.failures)} 条）", ""]
    if not result.failures:
        lines.append("无。")
    else:
        lines += ["| Case | 轮次 | 检查项 | 期望 | 实际 |", "|---|---|---|---|---|"]
        for f in result.failures[:200]:
            lines.append(
                f"| {f.get('case', '')} | {f.get('turn', '')} | {f.get('check', '')} "
                f"| {_short(f.get('expected'))} | {_short(f.get('got'))} |"
            )
        if len(result.failures) > 200:
            lines.append(f"\n> 只列前 200 条，完整明细见同名 JSON。")

    md = base.with_suffix(".md")
    md.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return md


def _short(value, limit: int = 120) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    text = " ".join(str(text).split()).replace("|", "\\|")
    return text[:limit] + ("…" if len(text) > limit else "")
