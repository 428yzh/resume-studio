#!/usr/bin/env python
"""问题单台账（问题单.xlsx）读写工具 —— xlsx 本身是唯一存储，这里只做行级增改。

用法（openpyxl 装在 backend/venv 里，用它的 python 跑）：
  backend/venv/Scripts/python issues.py list
  backend/venv/Scripts/python issues.py add --module 简历 --issue "..." --cause "..." [--found 2026-10-14] [--note "..."]
  backend/venv/Scripts/python issues.py update 18 --status 已修复 --commit abc1234 --fixed 2026-10-14 --tested 是

约定：
- 编号：纯数字 = 问题单（#1 起，历史已修复 #1-17 沿用 CLAUDE.md 编号）；TD-x 技术债 / GAP-x 功能缺口 / COV-x 覆盖盲区
- 状态：待处理 / 已修复 / 遗留待讨论 / 不做
- 是否测试：是 / 部分 / 否（具体 TC 编号写备注）
"""
import argparse
import sys
from pathlib import Path

try:
    from openpyxl import load_workbook
except ImportError:
    sys.exit("需要 openpyxl：backend/venv/Scripts/python -m pip install openpyxl（本机）")

XLSX = Path(__file__).with_name("问题单.xlsx")
COLUMNS = ["编号", "模块", "问题", "原因", "发现时间", "修复时间", "commit_id", "是否测试", "状态", "备注"]


def _load():
    if not XLSX.exists():
        sys.exit(f"找不到 {XLSX.name}")
    wb = load_workbook(XLSX)
    return wb, wb.active


def _row_of(ws, issue_id: str) -> int:
    for row in range(2, ws.max_row + 1):
        if str(ws.cell(row=row, column=1).value).strip() == issue_id:
            return row
    sys.exit(f"没有编号为 {issue_id} 的问题单")


def _next_id(ws) -> str:
    nums = [int(str(ws.cell(row=r, column=1).value)) for r in range(2, ws.max_row + 1)
            if str(ws.cell(row=r, column=1).value).strip().isdigit()]
    return str(max(nums, default=0) + 1)


def cmd_list(_args):
    _, ws = _load()
    for row in range(1, ws.max_row + 1):
        cells = [str(ws.cell(row=row, column=c).value or "") for c in range(1, len(COLUMNS) + 1)]
        if row == 1:
            print(" | ".join(cells))
            continue
        issue = cells[2][:40]
        print(f"{cells[0]:>6} | {cells[8]:<5} | {cells[1]:<6} | {issue:<42} | {cells[6] or '—':<8} | {cells[7] or '—'}")


def cmd_add(args):
    wb, ws = _load()
    row = ws.max_row + 1
    values = {
        "编号": _next_id(ws), "模块": args.module, "问题": args.issue, "原因": args.cause,
        "发现时间": args.found or "", "修复时间": "", "commit_id": "",
        "是否测试": args.tested or "否", "状态": args.status or "待处理", "备注": args.note or "",
    }
    for c, name in enumerate(COLUMNS, start=1):
        ws.cell(row=row, column=c, value=values[name])
    wb.save(XLSX)
    print(f"已添加 #{values['编号']}: {args.issue}")


def cmd_update(args):
    wb, ws = _load()
    row = _row_of(ws, args.issue_id)
    changed = []
    for name, value in [
        ("状态", args.status), ("commit_id", args.commit), ("修复时间", args.fixed),
        ("是否测试", args.tested), ("发现时间", args.found), ("原因", args.cause),
        ("问题", args.issue), ("备注", args.note),
    ]:
        if value is None:
            continue
        ws.cell(row=row, column=COLUMNS.index(name) + 1, value=value)
        changed.append(name)
    wb.save(XLSX)
    print(f"已更新 #{args.issue_id}: {'、'.join(changed) or '（无改动）'}")


def main():
    p = argparse.ArgumentParser(description="问题单台账读写")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("list").set_defaults(func=cmd_list)

    a = sub.add_parser("add")
    a.add_argument("--module", required=True)
    a.add_argument("--issue", required=True)
    a.add_argument("--cause", default="")
    a.add_argument("--found", default="")
    a.add_argument("--tested", default="")
    a.add_argument("--status", default="")
    a.add_argument("--note", default="")
    a.set_defaults(func=cmd_add)

    u = sub.add_parser("update")
    u.add_argument("issue_id")
    u.add_argument("--status")
    u.add_argument("--commit")
    u.add_argument("--fixed")
    u.add_argument("--tested")
    u.add_argument("--found")
    u.add_argument("--cause")
    u.add_argument("--issue")
    u.add_argument("--note")
    u.set_defaults(func=cmd_update)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
