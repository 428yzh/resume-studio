/**
 * 「继续学习」记住每个技能最后打开的单元（纯 UI 偏好，存 localStorage）。
 * 没有记录时退回后端 graph_summary.next_unit。
 */
const PREFIX = "last_unit__";

export interface LastUnit {
  step: number;
  title?: string;
}

function keyOf(userId: number | undefined, skillId: number): string {
  return `${PREFIX}u${userId ?? "anon"}__${skillId}`;
}

export function saveLastUnit(userId: number | undefined, skillId: number, unit: LastUnit): void {
  try { localStorage.setItem(keyOf(userId, skillId), JSON.stringify(unit)); } catch { /* ignore */ }
}

export function loadLastUnit(userId: number | undefined, skillId: number): LastUnit | null {
  try {
    const raw = localStorage.getItem(keyOf(userId, skillId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastUnit;
    return typeof parsed?.step === "number" ? parsed : null;
  } catch {
    return null;
  }
}
