export interface Skill {
  id: number;
  name: string;
  category: string;
  /** 0-100 自评；null = 尚未表态（「未验证」） */
  proficiency: number | null;
  source: string;
  notes: string;
  learned_at: string | null;
  created_at: string;
  updated_at?: string | null;
  /** 是否已生成知识图谱。树本身要单独取（getGraph），卡片只需要这个布尔 */
  has_graph: boolean;
  /** 是否已进入学习（有学习计划 / 勾过完成单元）；没生成图谱也可能为 true */
  has_plan?: boolean;
  /** 面试题是否已经在后台加载过；false = 可手动点「加载面试题」 */
  questions_synced?: boolean;
  /** 卡片正面的图谱摘要（列表/更新接口现算）；没图谱 → null */
  graph_summary?: GraphSummary | null;
}

/** 卡片正面三件套（设计 4.1）：覆盖率 × 状态 × 单元数。后端 `_graph_summary` 现算 */
export interface GraphSummary {
  /** 技能总分 = 有分的顶层块平均；null = 一块都没测过 */
  score: number | null;
  /** 分数来源：现在只剩 feynman（掌握度）；mixed 是历史多来源混合的老数据 */
  source?: "feynman" | "mixed" | null;
  /** 来源对应的证据条数（主题数） */
  evidence_count?: number;
  /** **费曼已验证**的子点数（只认客观覆盖证据） */
  tested: number;
  /** **已掌握**的子点数（费曼覆盖 或 自评「能讲清」） */
  mastered?: number;
  /** **已自测**的子点数 —— 分母。0 = 还没自测 */
  total: number;
  /** 图谱里全部子点数（分母按已自测算，但「共 N 个知识点」要用这个） */
  total_all?: number;
  /** 根下有几层（顶层算第 1 层） */
  depth: number;
  /** 图谱切分出的学习单元数（还没生成计划 = 0） */
  units: number;
  /** 当前该学的单元（没学完才有） */
  next_unit?: { step: number; title: string } | null;
  /** 已经学完（子点都接触过 / 勾过完成）的单元 step */
  done_units?: number[];
  lowest: { id: string; title: string; score: number; source?: string | null } | null;
}

/** 卡片状态四态（设计 4.1 状态 chip）。none = 没图谱 */
export type SkillStatus = "none" | "untested" | "gap" | "ok";

/** 技能名列表（去重、去空）—— 题库的技术选项就是技能库里的具体技术，不分类 */
export function skillNames(skills: Skill[]): string[] {
  return [...new Set(skills.map((s) => s.name.trim()).filter(Boolean))];
}

/** 状态判据。阈值只在这里；「是哪种档」复用 tierOf，不另写一份分界 */
export function statusOf(s: GraphSummary | null | undefined): SkillStatus {
  if (!s || !s.total) return "none";
  // 覆盖不到一半：样本太少，先别提分数（分数与覆盖率必须成对显示，结论 15）
  if ((s.mastered ?? s.tested) * 2 < s.total) return "untested";
  if (s.lowest && tierOf(s.lowest.score) === 1) return "gap"; // 有块掉进 <25 缺口档
  return "ok";
}

/* ─── 第三层子点（叶片）四态 · 全站唯一判定来源 ───────────────────────
   verified 费曼讲清（实心深绿）> heard 听到但没讲清（空心黄）> self 自评能讲清（空心嫩绿）> none 没接触

   **客观证据优先于自评**：费曼把「自评能讲清」判成「只提及没讲清」时显示黄圈 ——
   探测器只能证伪，这正是它该干的事。 */
export type LeafState = "verified" | "heard" | "self" | "none";

export function leafStateOf(
  id: string,
  scores: Record<string, NodeScore> = {},
  selfAssessment: Record<string, number> = {},
  mentioned?: Set<string>,
): LeafState {
  if (scores[id]?.covered) return "verified";
  if (mentioned?.has(id)) return "heard";
  const rating = selfAssessment[id];
  if (rating === 2) return "self";
  if (rating === 1) return "heard";
  return "none";
}

/** 整棵树 / 单个主题的进度：分母是**已自测**的子点（没自测的不算掌握也不算没掌握）。
 *  **与后端 `_graph_summary` 同口径，改一边就得改另一边** */
export interface TreeProgress {
  mastered: number;
  verified: number;
  /** 已自测的子点数（分母） */
  total: number;
  /** 图谱里全部子点数（页头「共 N 个知识点」） */
  totalAll: number;
  pct: number;
}

export function treeProgress(
  nodes: GraphNode[],
  scores: Record<string, NodeScore> = {},
  selfAssessment: Record<string, number> = {},
  mentioned?: Set<string>,
): TreeProgress {
  let mastered = 0;
  let verified = 0;
  let total = 0;
  let totalAll = 0;
  for (const topic of nodes) {
    const kids = topic.children ?? [];
    if (!kids.length) {
      // 无子点的主题自己算一个单元：有直接证据即算已掌握
      totalAll += 1;
      if ((scores[topic.id]?.own ?? 0) > 0) {
        total += 1;
        mastered += 1;
        verified += 1;
      }
      continue;
    }
    totalAll += kids.length;
    for (const kid of kids) {
      const state = leafStateOf(kid.id, scores, selfAssessment, mentioned);
      if (state === "none") continue; // 没自测：不进分母
      total += 1;
      if (state === "verified") {
        mastered += 1;
        verified += 1;
      } else if (state === "self") {
        mastered += 1;
      }
    }
  }
  return { mastered, verified, total, totalAll, pct: total ? Math.round((mastered / total) * 100) : 0 };
}

/** 单个主题下的进度（图谱每根枝条右侧的 k/n） */
export function branchProgress(
  topic: GraphNode,
  scores: Record<string, NodeScore> = {},
  selfAssessment: Record<string, number> = {},
  mentioned?: Set<string>,
): TreeProgress {
  return treeProgress([topic], scores, selfAssessment, mentioned);
}

/** 查重用的归一化名：去多余空白 + 大小写不敏感。**与后端 `app/api/skills.py::normalize_skill_name`
 *  同一规则，改一边就得改另一边** */
export function normalizeSkillName(name: string): string {
  return (name || "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** 相似名判据：去掉分隔符与版本后缀后相同就算「像同一个技术」。
 *  `React / React.js / ReactJS` → react；`Node.js / NodeJS` → node；`C++ / C#` 不受影响（符号不剥）。
 *  **只用于导入前提示，不参与查重落库** —— 相似不等于同一个，合并与否由用户确认 */
export function skillSimilarityKey(name: string): string {
  const key = (name || "").toLowerCase().replace(/[\s._-]+/g, "");
  return key.length >= 4 && key.endsWith("js") ? key.slice(0, -2) : key;
}

/** 在已有技能里找「像同一个技术、但不是同名」的那条（React vs React.js）。找不到返回 null */
export function findSimilarSkill(name: string, existing: string[]): string | null {
  const key = skillSimilarityKey(name);
  if (!key) return null;
  const self = normalizeSkillName(name);
  return existing.find((n) => skillSimilarityKey(n) === key && normalizeSkillName(n) !== self) ?? null;
}

/** 知识图谱节点。id 由服务端分配（1 / 1.2 / 1.2.3），是分数落点和笔记归属的锚 */
export interface GraphNode {
  id: string;
  title: string;
  children: GraphNode[];
}

/** 一个节点的掌握分。**只有第二层主题有分**：score=null 即未测（不是 0）。
 *  第三层子点 score 恒为 null，只有 covered 标记（绿色覆盖点）。 */
export interface NodeScore {
  score: number | null;
  /** 分数来源：现在只剩 feynman（五维掌握度）；mixed 是历史多来源混合的旧数据 */
  source?: "feynman" | "mixed" | null;
  /** 来源对应的证据条数：quiz = 作答题数；feynman = 主题数 */
  source_count?: number;
  answered: number;
  /** 直接证据条数（答题 / 费曼五维，不含子节点累加） */
  own?: number;
  /** 顶层主题：第三层子点覆盖率（0–1）；null = 没有子点，按 100% 算 */
  coverage?: number | null;
  /** 第三层子点：是否被费曼讲解覆盖（只标绿，不打分）；顶层为 null */
  covered?: boolean | null;
}

export interface KnowledgeGraph {
  nodes: GraphNode[];
  /** true = 树的容量约束两次都没过。仍可用，但父节点累加会偏，要显式提示 */
  degraded: boolean;
  issues: string[];
  /** 每个节点的掌握分，GET 图谱时现算（不落库）。未生成图谱 / 老响应没有这个字段 */
  scores?: Record<string, NodeScore>;
  /** 第三层子点熟悉度自评：0 没接触 / 1 听过 / 2 能讲清。费曼讲到时覆盖写入 */
  self_assessment?: Record<string, number>;
}

/** 分数档：4 熟练 / 3 基本可用 / 2 有缝 / 1 缺口 / 0 未测。
 *  和设计稿的 t0–t4 一一对应，**阈值只在这里**，改档位改这一处。 */
export function tierOf(score: number | null | undefined): 0 | 1 | 2 | 3 | 4 {
  if (score === null || score === undefined) return 0;
  if (score >= 75) return 4;
  if (score >= 50) return 3;
  if (score >= 25) return 2;
  return 1;
}

/** 技能总分 = 有分的顶层块平均（未测的块不摊进来）。null = 一块都没测过 */
export function skillTotal(nodes: GraphNode[], scores: Record<string, NodeScore> = {}): number | null {
  const vals = nodes.map((n) => scores[n.id]?.score).filter((s): s is number => typeof s === "number");
  if (!vals.length) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

/** 取出图谱里 id 命中的节点（含各自子树），保持原顺序。单元能覆盖多个顶层节点（了解档会合并）。
 *  镜像后端 `_find_nodes` —— 前端要靠它把单元分到的那块挑出来渲染深入讲解入口。 */
export function findNodes(nodes: GraphNode[], ids: string[]): GraphNode[] {
  const want = new Set(ids);
  const out: GraphNode[] = [];
  for (const n of nodes) {
    if (want.has(n.id)) out.push(n);
    else out.push(...findNodes(n.children, ids));
  }
  return out;
}

/** 学习笔记（Cornell 原文）。搬服务端是为了让 AI 能复盘 —— 留在浏览器里，服务端拿不到原文 */
export interface SkillNote {
  unit_key: string;
  /** JSON {cues, notes, summary}，原样存取 */
  cornell: string;
  /** 漂浮便签原文（「随手记」），和 Cornell 同一条记录、各自字段 */
  sticky?: string;
  updated_at?: string;
}

/** 某块内容的漂浮便签。没有这条笔记 / 没写过便签都返回空串 */
export function findSticky(notes: SkillNote[], unitKey: string): string {
  return notes.find((n) => n.unit_key === unitKey)?.sticky || "";
}

/** 这条笔记挂在哪一块图谱上：节点 id 逗号连接（了解档一个单元会合并顶层节点 → "4,5"）。
 *  不用学习计划的步骤号 —— 换 required_level 重新切分会让旧步骤号指向别的内容，笔记就静默错位。
 *  老计划（② 之前）没有 node_ids，退回 "step{n}"。**跟后端 unit_key 是同一个约定**。 */
export function unitKeyOf(step: { step: number; node_ids?: string[] }): string {
  return step.node_ids?.length ? step.node_ids.join(",") : `step${step.step}`;
}

export interface SkillCreate {
  name: string;
  category?: string;
  proficiency?: number | null;
  source?: string;
  notes?: string;
}

export interface LearningResource {
  id: number;
  skill_id: number;
  title: string;
  url: string;
  type: string;
  completed: boolean;
}

export interface LearningResourceCreate {
  title: string;
  url?: string;
  type?: string;
  completed?: boolean;
}

export interface InterviewQuestion {
  id: number;
  skill_id: number;
  question: string;
  answer: string;
  difficulty: string;
}

export interface InterviewQuestionCreate {
  question: string;
  answer?: string;
  difficulty?: string;
}

/** 分数标签：只有 Feynman 五维齐的分叫掌握度；多来源混合叫参考分 */
export function scoreLabel(source?: string | null): string {
  if (source === "feynman") return "掌握度";
  if (source === "mixed") return "参考分";
  return "分数";
}

/** 证据标签：feynman 显示「五维齐」；mixed 显示条数 */
export function evidenceLabel(source?: string | null, count = 0): string {
  if (source === "feynman") return "五维齐";
  if (source === "mixed") return `${count} 条证据`;
  return "";
}

/** 新建/编辑技能的分类可选项：内置默认分类兜底（空技能库也得能选），并并入已有分类（保留自定义分类） */
export const DEFAULT_SKILL_CATEGORIES = ["前端", "后端", "数据库", "工具", "运维", "其他"];

export function skillCategoryOptions(existing: Array<string | undefined | null>): string[] {
  return [...new Set([...DEFAULT_SKILL_CATEGORIES, ...existing.filter((c): c is string => !!c)])];
}
