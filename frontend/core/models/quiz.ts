export interface Question {
  id: number;
  type: "single_choice" | "multi_choice" | "essay";
  question_text: string;
  options: { key: string; text: string }[] | [];
  correct_answer: string;
  skill_ids: number[];
  jd_analysis_id: number | null;
  created_at: string;
}

export type QuizMode = "practice" | "exam" | "assessment";

export interface QuizSession {
  id: number;
  mode: QuizMode;
  question_ids: number[];
  status: "in_progress" | "completed";
  score: number;
  total_questions: number;
  correct_count: number;
  started_at: string;
  completed_at: string | null;
}

export interface QuizAnswer {
  id: number;
  session_id: number;
  question_id: number;
  user_answer: string;
  is_correct: boolean | null;
  ai_score: number | null;
  ai_feedback: string;
  ai_reference: string;
  answered_at: string;
}

/** 初测单元分：单元 = 图谱顶层节点，只统计本场作答 */
export interface UnitScore {
  id: string;
  title: string;
  score: number | null;
  question_count: number;
  answered: number;
}

export interface QuizSessionDetail extends QuizSession {
  questions: Question[];
  answers: QuizAnswer[];
  skill_id?: number | null;
  skill_name?: string | null;
  unit_scores?: UnitScore[] | null;
}

export interface AssessmentStartResponse {
  session_id: number;
  skill_id: number;
  total_questions: number;
}

export interface GenerateRequest {
  mode: "practice" | "exam";
  skill_ids?: number[];
  /** 单元级出题：块来自这个技能的图谱（配 node_ids 用，服务端只认这对组合） */
  skill_id?: number;
  /** 单元块 = 这几个图谱节点（含子树）。每题会挂回块里的一个 node_id，答完分数落回节点 */
  node_ids?: string[];
  jd_analysis_id?: number;
  counts?: { single_choice?: number; multi_choice?: number; essay?: number };
}

export interface SessionListItem {
  id: number;
  mode: QuizMode;
  status: "in_progress" | "completed";
  score: number;
  total_questions: number;
  correct_count: number;
  started_at: string;
  completed_at: string | null;
}
