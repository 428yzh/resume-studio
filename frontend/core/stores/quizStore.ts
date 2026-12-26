import { create } from "zustand";
import { api } from "@core/api/client";
import { singleFlight } from "@core/api/singleFlight";
import type { Question, QuizSession, QuizSessionDetail, SessionListItem, GenerateRequest, AssessmentStartResponse } from "@core/models/quiz";
import { hasUnavailableField } from "@core/services/aiDegrade";

interface QuizState {
  // Lists
  sessions: SessionListItem[];
  currentSession: QuizSessionDetail | null;

  // Question generation
  generatedQuestions: Question[];
  currentAnswers: Record<number, string>;

  // Loading
  loading: boolean;
  submitting: boolean;
  error: string | null;

  // Actions
  generateQuestions: (req: GenerateRequest) => Promise<Question[]>;
  startAssessment: (skillId: number) => Promise<AssessmentStartResponse>;
  createSession: (mode: "practice" | "exam", questionIds: number[]) => Promise<QuizSession>;
  fetchSession: (id: number) => Promise<void>;
  submitSession: (sessionId: number, answers: Record<number, string>) => Promise<void>;
  fetchSessions: () => Promise<void>;
  deleteSession: (id: number) => Promise<void>;
  setAnswer: (questionId: number, answer: string) => void;
  clearGenerated: () => void;
}

export const useQuizStore = create<QuizState>((set, get) => ({
  sessions: [],
  currentSession: null,
  generatedQuestions: [],
  currentAnswers: {},
  loading: false,
  submitting: false,
  error: null,

  generateQuestions: (req: GenerateRequest) =>
    // 出题一次就落一批题：错误页「重试」连点会生成好几份
    singleFlight(`quiz:generate:${JSON.stringify(req)}`, async () => {
      set({ loading: true, error: null });
      try {
        const questions = await api.post<Question[]>("/api/questions/generate", req);
        if (hasUnavailableField(questions)) {
          set({ error: "AI 服务暂不可用，请稍后再试", loading: false });
          return [];
        }
        set({ generatedQuestions: questions, currentAnswers: {}, loading: false });
        return questions;
      } catch (e) {
        set({ error: (e as Error).message, loading: false });
        throw e;
      }
    }),

  startAssessment: (skillId: number) =>
    singleFlight(`quiz:assessment:${skillId}`, async () => {
      // 初测由后端一键出题建场。不碰全局 loading：技能卡有自己的「出题中」局部状态，
      // 全局 loading 会让题库/记录页跟着转。
      set({ error: null });
      try {
        const result = await api.post<AssessmentStartResponse>("/api/quiz/assessment", { skill_id: skillId });
        // 跳新场次时先清掉旧 session，避免结果页闪一下上一场
        set({ currentSession: null });
        return result;
      } catch (e) {
        set({ error: (e as Error).message });
        throw e;
      }
    }),

  createSession: (mode: "practice" | "exam", questionIds: number[]) =>
    singleFlight(`quiz:session:${mode}:${questionIds.join(",")}`, async () => {
      set({ loading: true, error: null });
      try {
        const session = await api.post<QuizSession>("/api/quiz/sessions", { mode, question_ids: questionIds });
        set({ loading: false });
        return session;
      } catch (e) {
        set({ error: (e as Error).message, loading: false });
        throw e;
      }
    }),

  fetchSession: async (id: number) => {
    set({ loading: true, error: null });
    try {
      const session = await api.get<QuizSessionDetail>(`/api/quiz/sessions/${id}`);
      set({ currentSession: session, loading: false });
    } catch (e) {
      set({ error: (e as Error).message, loading: false });
    }
  },

  submitSession: (sessionId: number, answers: Record<number, string>) =>
    // 交卷里问答题要花 AI 评分：连点会重复判分、重复写答案
    singleFlight(`quiz:submit:${sessionId}`, async () => {
      set({ submitting: true, error: null });
      try {
        await api.post(`/api/quiz/sessions/${sessionId}/submit`, { answers });
        // 重新拉取：判分结果（is_correct / ai_score / ai_feedback）只在服务端生成，
        // 不刷新的话交卷后结果页拿到的是交卷前的旧 answers（空数组）。
        await get().fetchSession(sessionId);
        set({ submitting: false });
      } catch (e) {
        set({ error: (e as Error).message, submitting: false });
        throw e;
      }
    }),

  fetchSessions: async () => {
    set({ loading: true, error: null });
    try {
      const sessions = await api.get<SessionListItem[]>("/api/quiz/sessions");
      set({ sessions, loading: false });
    } catch (e) {
      set({ error: (e as Error).message, loading: false });
    }
  },

  deleteSession: async (id: number) => {
    set({ error: null });
    try {
      await api.del(`/api/quiz/sessions/${id}`);
      set((s) => ({ sessions: s.sessions.filter((x) => x.id !== id) }));
    } catch (e) {
      // 与 deleteResume / deleteSkill 一致：删除失败只记错误，不抛给调用方
      set({ error: (e as Error).message });
    }
  },

  setAnswer: (questionId: number, answer: string) => {
    set((s) => ({ currentAnswers: { ...s.currentAnswers, [questionId]: answer } }));
  },

  clearGenerated: () => {
    set({ generatedQuestions: [], currentAnswers: {} });
  },
}));
