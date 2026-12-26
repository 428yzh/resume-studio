/** 面试鸭题库：题目原文 + AI 讲解（生成一次后是缓存）；没有节选 */
export interface TruthQuestion {
  id: number;
  question: string;
  source_question_id: string;
  answer_ai: string;
  tech_tags: string[];
  round: string;
  favorite: boolean;
  familiar: boolean;
  difficulty: "easy" | "medium" | "hard" | string;
  note: string;
  review_due: string | null;
  review_interval: number;
  review_ease: number;
  review_count: number;
  last_reviewed_at: string | null;
  post_id: number;
  source: string;
  question_url: string;
  post_title: string;
  post_url: string;
  posted_at: string;
  company: string;
}

export interface TruthCount {
  name: string;
  count: number;
}

/** 筛选条收起时最多显示几个（选项来自技能库的技能名，见 skillNames） */
export const CHIP_LIMIT = 12;

/** 收起态可见的分类：前 limit 个 + 当前选中的（选中的不能被收起来） */
export function visibleChips(chips: string[], selected: string, limit = CHIP_LIMIT): string[] {
  const visible = chips.slice(0, limit);
  if (selected && chips.includes(selected) && !visible.includes(selected)) {
    visible.push(selected);
  }
  return visible;
}

export interface TruthQuestionList {
  items: TruthQuestion[];
  total: number;
  companies: TruthCount[];
  tech_tags: TruthCount[];
}

export interface TruthPost {
  id: number;
  company: string;
  source: string;
  title: string;
  url: string;
  author: string;
  posted_at: string;
  excerpt: string;
  question_count: number;
}

export interface TruthPostDetail extends TruthPost {
  content: string;
  questions: TruthQuestion[];
}

export interface TruthQuestionDetail {
  question: TruthQuestion;
  siblings: { id: number; question: string; favorite: boolean; familiar: boolean }[];
}

export type CrawlStatus = "running" | "done" | "error" | "cancelled";
export type CrawlStage = "searching" | "fetching" | "generating" | "done";

export interface CrawlJob {
  id: string;
  status: CrawlStatus;
  stage: CrawlStage;
  total: number;
  processed: number;
  questions: number;
  failed: number;
  ai_ms: number;
  ai_calls: number;
  message: string;
}

export interface TruthFilters {
  company: string;
  tech: string;
  q: string;
  favorite: boolean;
  familiar: boolean;
}

export interface CrawlRequest {
  company: string;
  tech: string;
  limit: number;
}
