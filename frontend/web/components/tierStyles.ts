/* 分数档「怎么画」—— 阈值只在 core/models/skill.ts::tierOf，这里只放配色与样式。
   图谱节点、技能缩图、评估单元共用这一份，改档位颜色只改这里。 */

export const TIER_COLOR: Record<number, string> = {
  4: "#0f7b6c",
  3: "#4f8177",
  2: "#787774",
  1: "#9a5b0b",
  0: "#cfcec9",
};

export const TIER_CLS: Record<number, { chip: string; pill: string; name: string }> = {
  4: { chip: "bg-green/15 border-green/40", pill: "text-green", name: "text-ink" },
  3: { chip: "bg-green/5 border-green/20", pill: "text-green/80", name: "text-ink" },
  2: { chip: "bg-surface border-hairline", pill: "text-slate", name: "text-ink" },
  1: { chip: "bg-amber/10 border-amber/30", pill: "text-amber", name: "text-ink" },
  0: { chip: "bg-transparent border-dashed border-muted", pill: "text-muted", name: "text-muted" },
};
