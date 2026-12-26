// ─── 五维 rubric（规则与档位描述只在后端 app/services/rubric.py，前端只用 key + 展示文案）───
export type RubricDimensionKey = "accuracy" | "simplification" | "causality" | "boundary" | "transfer";
export type RubricBand = 0 | 0.3 | 0.6 | 0.9;
export type FeynmanAction = "fact_check" | "term_decompress" | "socratic" | "off_topic";

export const RUBRIC_DIMENSIONS: { key: RubricDimensionKey; label: string }[] = [
  { key: "accuracy", label: "准确性" },
  { key: "simplification", label: "无术语简化" },
  { key: "causality", label: "因果结构" },
  { key: "boundary", label: "边界与反例" },
  { key: "transfer", label: "迁移举例" },
];

export const ACTION_LABELS: Record<FeynmanAction, string> = {
  fact_check: "事实核验",
  term_decompress: "术语解压",
  socratic: "追问",
  off_topic: "换主题",
};

/** 单轮诊断的一维更新：evidence 是用户本轮原话（服务端已校验必填） */
export interface RubricUpdate {
  dimension: RubricDimensionKey;
  score: RubricBand;
  evidence: string[];
  judge_reason: string;
  missing: string[];
  follow_up: string[];
  confidence: "high" | "medium" | "low";
  node_id: string | null;
}

export interface TermIssue {
  term: string;
  layers: string[];
  reason: string;
}

/** 诊断器标记的本轮覆盖点（第三层子点，只标绿，不打分） */
export interface CoveredChild {
  node_id: string;
  evidence: string[];
}

/** SSE 首帧：代码按规则选定的动作 + 本轮五维更新 + 覆盖标记 */
export interface RubricDiagnosis {
  action: FeynmanAction;
  focus_dimension: RubricDimensionKey | null;
  node_id: string | null;
  dimensions: RubricUpdate[];
  term_issues: TermIssue[];
  hard_error: boolean;
  ready: boolean;
  /** 本轮讲清的第三层子点（准确性 ≥0.6 且有解释性内容） */
  covered_children: CoveredChild[];
  /** 本轮只提到、没讲清的子点（只作提示，不计覆盖率） */
  mentioned_children: CoveredChild[];
  /** 本轮主题的覆盖率（0–1）；null = 这个主题没有子点 */
  coverage: number | null;
  /** 用户这轮讲的是房间里的另一个主题：不落证据，提示切主题 */
  off_topic?: { node_id: string; title: string } | null;
  degraded: boolean;
}

/** 每轮旁听反馈：一句具体表扬 + 一句复述（复述在 UI 里弱化） */
export interface RoundReflection {
  praise: string;
  listen: string;
}

export interface RubricEvidence {
  id: number;
  message_id: number | null;
  node_id: string | null;
  dimension: RubricDimensionKey;
  score: RubricBand;
  evidence: string[];
  judge_reason: string;
  missing: string[];
  follow_up: string[];
  confidence: string;
  created_at: string;
}

export interface RubricDimensionState {
  stable: number | null;
  latest: number | null;
  count: number;
  /** 出分用值：无术语简化是劣化指标，缺失时按 0.9 计 */
  effective: number | null;
}

/** 房间级五维现状（GET /topics/:id 返回，稳定值由后端棘轮算，前端不复制规则） */
export interface RubricState {
  dimensions: Record<RubricDimensionKey, RubricDimensionState>;
  ready: boolean;
}

export interface FeynmanMessage {
  id: number;
  role: "user" | "ai";
  content: string;
  level: number | null;
  action: string;
  created_at: string;
}

export interface FeynmanProblem {
  id: number;
  topic_id: number;
  content: string;
  source: string;
  node_id?: string | null;
  dimension?: string;
  status: "open" | "resolved";
  created_at: string;
  resolved_at: string | null;
}

export interface FeynmanPoint {
  id: string;
  title: string;
  /** 空 = 可讲的第二层主题；有值 = 该主题的覆盖清单点（第三层） */
  parent_id?: string | null;
}

export interface FeynmanQuestion {
  id: number;
  question: string;
  dimension: string;
  node_id: string | null;
  /** open / ignored / resolved */
  status: string;
  created_at: string;
}

export interface FeynmanTopic {
  id: number;
  skill_id: number | null;
  name: string;
  level: number;
  status: "learning" | "completed";
  breadth_left: number;
  depth_left: number;
  learning_summary: Record<string, unknown> | null;
  weak_points: string[];
  knowledge_points: FeynmanPoint[]; // 点单：选中的第二层主题 + 它们的直接子点
  covered_points: string[]; // 累计讲清的第三层子点 id（计入覆盖率，只增不减）
  mentioned_points: string[]; // 只提到、没讲清的子点 id（只作提示）
  problems: FeynmanProblem[];
  /** 候选追问队列（诊断器产出，用户可忽略/标记已解决） */
  question_queue?: FeynmanQuestion[];
  created_at: string;
  updated_at: string;
  messages: FeynmanMessage[];
  /** 五维证据（每轮每维一条）；旧房间为空 */
  evidence: RubricEvidence[];
  rubric_state: RubricState;
}

export interface FeynmanTopicListItem {
  id: number;
  skill_id: number | null;
  name: string;
  level: number;
  status: "learning" | "completed";
  breadth_left: number;
  depth_left: number;
  weak_points: string[];
  /** 房间覆盖的第二层主题 id（判断「这个单元是否已有房间」用） */
  topic_ids: string[];
  has_problems: boolean;
  total_messages: number;
  created_at: string;
  updated_at: string;
}

export interface CreateTopicRequest {
  skill_id: number;
  /** 可选：不传/空 = 默认覆盖技能图谱的全部顶层主题 */
  node_ids?: string[];
  /** 不传：默认用技能名（显式 node_ids 时用主题名拼接） */
  name?: string;
}
