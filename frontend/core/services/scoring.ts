/**
 * Cornell 笔记读取工具。
 *
 * 2026-11-12 删除了「按笔记字数给学习单元打 80–100 分」的评分逻辑：
 * 字数不能证明掌握，图谱分数只认费曼五维与作答证据。步骤进度改由图谱
 * 已掌握子点比例算（见 WorkbenchLearningPath）。
 */

import type { SkillNote } from "@core/models/skill";

export interface CornellNotes {
  cues: string[];
  notes: string;
  summary: string;
}

/** 读取浏览器里的旧笔记（搬服务端之前写的）。只在服务端还没有这条时用来认领一次，
 *  认领完就归服务端管 —— 留着这个函数是为了别把用户写过的笔记丢在浏览器里 */
export function loadCornellFromStorage(skillId: number, stepNumber: number): CornellNotes | null {
  try {
    const raw = localStorage.getItem(`cornell__${skillId}__step${stepNumber}`);
    if (!raw) return null;
    return JSON.parse(raw) as CornellNotes;
  } catch {
    return null;
  }
}

/** 某块内容的笔记。按 unit_key（节点 id）找，不再按步骤号 */
export function findCornell(notes: SkillNote[], unitKey: string): CornellNotes | null {
  const raw = notes.find((n) => n.unit_key === unitKey)?.cornell;
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CornellNotes;
  } catch {
    return null;
  }
}
