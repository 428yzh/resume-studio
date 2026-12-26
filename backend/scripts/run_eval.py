"""统一评测入口。

用法（在 backend/ 下）：
    python scripts/run_eval.py --suite feynman --judge --repeat 1
    python scripts/run_eval.py --suite safety --suite degraded
    python scripts/run_eval.py --suite all --dry-run          # 只校验数据集结构，不调 AI
    python scripts/run_eval.py --suite feynman --min diagnosis_band_acc=0.8 --min action_acc=0.8

退出码：0 = 全过；1 = 低于阈值；2 = 环境不满足（没配 key / 数据集坏了）。
"""
from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

# 允许 `python scripts/run_eval.py`：把 backend/ 加进 import 路径
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from evaluators import checks, explain, feynman, polish, truth  # noqa: E402
from evaluators.common import EVALS_DIR, SuiteResult, load_json, write_report  # noqa: E402


def _check_structure(name: str, path: Path, key: str) -> list[str]:
    problems = []
    try:
        data = load_json(path)
    except Exception as exc:  # noqa: BLE001
        return [f"{name}: 读取失败 {exc}"]
    items = data.get(key) or []
    if not items:
        problems.append(f"{name}: {key} 为空")
    ids = [item.get("id") for item in items]
    if len(ids) != len(set(ids)):
        problems.append(f"{name}: id 重复")
    return problems


def _dry_run(suites: list[str]) -> int:
    targets = {
        "feynman": EVALS_DIR / "feynman" / "feynman_eval_v2.json",
        "polish": EVALS_DIR / "polish" / "polish_cases.json",
        "truth": EVALS_DIR / "truth" / "truth_golden.json",
        "explain": EVALS_DIR / "explain" / "explain_cases.json",
    }
    problems: list[str] = []
    for name in suites:
        if name in targets:
            problems += _check_structure(name, targets[name], "cases")
    for name in ("feynman", "polish", "truth", "explain"):
        if name in suites:
            data = load_json(targets[name])
            print(f"{name}: {len(data.get('cases') or [])} cases (结构 OK)")
    print("dry-run: " + ("通过" if not problems else "；".join(problems)))
    return 0 if not problems else 2


def _parse_min(values: list[str]) -> dict[str, float]:
    out = {}
    for item in values or []:
        if "=" not in item:
            raise SystemExit(f"--min 需要 metric=value，收到 {item!r}")
        name, raw = item.split("=", 1)
        out[name.strip()] = float(raw)
    return out


def _print(result: SuiteResult) -> None:
    print(f"\n=== {result.suite} ===")
    for name, value in sorted(result.metrics.items()):
        print(f"  {name:28s} {value:.2%}" if value <= 1 else f"  {name:28s} {value}")
    print(f"  失败明细 {len(result.failures)} 条")
    for failure in result.failures[:10]:
        print(
            f"    - {failure.get('case')} / {failure.get('turn')} / {failure.get('check')}: "
            f"{failure.get('got')}"
        )


async def _main(args) -> int:
    suites = args.suite or ["all"]
    if "all" in suites:
        suites = ["feynman", "polish", "truth", "explain", "safety", "degraded"]
    if args.dry_run:
        return _dry_run(suites)

    thresholds = _parse_min(args.min)
    results: list[SuiteResult] = []
    exit_code = 0

    for name in suites:
        try:
            if name == "feynman":
                result = await feynman.run(limit=args.limit, judge=args.judge,
                                           repeat=args.repeat, concurrency=args.concurrency)
            elif name == "polish":
                result = await polish.run(limit=args.limit)
            elif name == "truth":
                result = await truth.run(limit=args.limit)
            elif name == "explain":
                result = await explain.run(limit=args.limit)
            elif name == "safety":
                result = checks.run_safety()
            elif name == "degraded":
                result = await checks.run_degraded()
            else:
                raise SystemExit(f"未知 suite: {name}")
        except RuntimeError as exc:
            print(f"[{name}] 跳过：{exc}")
            exit_code = max(exit_code, 2)
            continue
        results.append(result)
        _print(result)
        write_report(result, Path(args.out) if args.out else None)

        bad = result.below(thresholds)
        if bad:
            exit_code = max(exit_code, 1)
            print("  未达阈值：" + "、".join(f"{k}={v:.2%}" for k, v in bad.items()))

    if args.json:
        import json
        print(json.dumps([r.to_dict() for r in results], ensure_ascii=False, indent=2))
    return exit_code


def main() -> None:
    parser = argparse.ArgumentParser(description="评测入口")
    parser.add_argument("--suite", action="append", choices=[
        "feynman", "polish", "truth", "explain", "safety", "degraded", "all",
    ], help="可重复；默认 all")
    parser.add_argument("--limit", type=int, default=None, help="只跑前 N 个 case")
    parser.add_argument("--repeat", type=int, default=1, help="费曼 pass^k 重复次数")
    parser.add_argument("--judge", action="store_true", help="费曼回复走 LLM 判卷（C1-C5）")
    parser.add_argument("--concurrency", type=int, default=3, help="费曼 case 并发")
    parser.add_argument("--min", action="append", default=[], metavar="METRIC=VALUE",
                        help="阈值门禁，可重复：--min action_acc=0.8")
    parser.add_argument("--out", default=None, help="报告输出目录")
    parser.add_argument("--dry-run", action="store_true", help="只校验数据集结构，不调 AI")
    parser.add_argument("--json", action="store_true", help="把结果 JSON 打到 stdout")
    raise SystemExit(asyncio.run(_main(parser.parse_args())))


if __name__ == "__main__":
    main()
