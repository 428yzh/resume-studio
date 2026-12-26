export interface LearningPlan {
  required_level: string;
  /** node_ids = 这个单元覆盖了图谱的哪几个顶层节点（结论 9：一个单元 = 图谱的一块）。
   *  可选：② 之前生成的 9 个旧计划没有这个字段，不必迁移（结论 33）。 */
  steps: { step: number; type?: string; title: string; description: string; estimated_hours: number; topics: string[]; node_ids?: string[] }[];
  milestones: string[];
  /** 覆盖没通过校验时的缺口清单，正常为 undefined */
  coverage_issues?: string[];
}

import { create } from "zustand";
import { api, notifyIfUnauthorized } from "@core/api/client";
import { singleFlight } from "@core/api/singleFlight";
import { hasUnavailableField } from "@core/services/aiDegrade";
import { cacheGetJSON, cacheSet, questionsCacheKey, hasQuestions } from "@core/services/localCache";
import type { Skill, SkillCreate, LearningResource, LearningResourceCreate, InterviewQuestion, InterviewQuestionCreate, KnowledgeGraph, SkillNote } from "@core/models/skill";
import type { JDAnalysis, JDAnalysisListItem } from "@core/models/jd";

/** 点击技术名加载的「由易到难的面试题」（/api/ai/skill-questions） */
export interface SkillQuestions {
  questions: { question: string; difficulty: string; answer_hint: string }[];
}

interface SkillState {
  skills: Skill[];
  analyses: JDAnalysisListItem[];
  currentAnalysis: JDAnalysis | null;
  resources: LearningResource[];
  questions: InterviewQuestion[];
  learningPlan: LearningPlan | null;
  learningPlanSkillId: number | null; // learningPlan 属于哪个技能，防止跨技能串用
  loadingPlan: boolean;
  /** 生成学习计划的开始时刻（等待计时器锚点：锚请求发出，不锚组件挂载） */
  planStartedAt: number | null;
  knowledgeGraph: KnowledgeGraph | null;
  graphSkillId: number | null; // knowledgeGraph 属于哪个技能：展开 A 再展开 B，不能再拿 A 的树渲染 B
  loadingGraph: boolean;
  /** 当前技能的笔记（含那块内容的 Cornell 原文） */
  notes: SkillNote[];
  /** notes 属于哪个技能 —— 同 learningPlanSkillId / graphSkillId，防跨技能串用 */
  notesSkillId: number | null;
  loading: boolean;
  error: string | null;
  /** 正在跑 JD 分析的开始时刻。锚 store 不锚组件：切页回来计时继续，侧栏任务条也读它 */
  jdAnalyzeStartedAt: number | null;
  cancelAnalyzeJD: () => void;
  /** JD 页的 AI 生成任务状态放在 store：离开再回来（切页 / 返回）时，生成中的提示不能丢 */
  techQuestions: Record<string, SkillQuestions>;      // 按技术名
  techQuestionsLoading: Record<string, boolean>;
  techQuestionsErrors: Record<string, string>;
  techQuestionsStartedAt: Record<string, number | null>; // 点技术名出题的计时锚点
  loadTechQuestions: (techName: string, category: string, requiredLevel: string) => Promise<void>;

  fetchSkills: (category?: string) => Promise<void>;
  addSkill: (data: SkillCreate) => Promise<Skill>;
  updateSkill: (id: number, data: Partial<SkillCreate>) => Promise<void>;
  /** 拖拽换分类：只改 category，不触发整页 loading（否则每次拖动闪加载点） */
  moveSkillToCategory: (id: number, category: string) => Promise<void>;
  /** 整类改名：把属于 from 的所有技能改成 to（to 为空串 = 归到「未分类」） */
  renameCategory: (from: string, to: string) => Promise<void>;
  deleteSkill: (id: number) => Promise<void>;
  analyzeJD: (jdText: string, company?: string, position?: string, resumeId?: number) => Promise<JDAnalysis>;
  fetchAnalyses: () => Promise<void>;
  fetchAnalysis: (id: number) => Promise<void>;
  updateAnalysis: (id: number, data: { title?: string; company?: string; position?: string }) => Promise<void>;
  deleteAnalysis: (id: number) => Promise<void>;
  fetchResources: (skillId: number) => Promise<void>;
  addResource: (skillId: number, data: LearningResourceCreate) => Promise<void>;
  updateResource: (skillId: number, resourceId: number, data: Partial<LearningResourceCreate>) => Promise<void>;
  deleteResource: (skillId: number, resourceId: number) => Promise<void>;
  fetchQuestions: (skillId: number) => Promise<void>;
  addQuestion: (skillId: number, data: InterviewQuestionCreate) => Promise<void>;
  updateQuestion: (skillId: number, questionId: number, data: Partial<InterviewQuestionCreate>) => Promise<void>;
  deleteQuestion: (skillId: number, questionId: number) => Promise<void>;
  fetchLearningPlan: (skillId: number) => Promise<void>;
  generateLearningPlan: (skillId: number, requiredLevel: string, priorUnderstanding?: string) => Promise<void>;
  fetchGraph: (skillId: number) => Promise<KnowledgeGraph | null>;
  generateGraph: (skillId: number) => Promise<void>;
  saveSelfAssessment: (skillId: number, ratings: Record<string, number>) => Promise<void>;
  syncQuestions: (skillId: number) => Promise<void>;
  fetchNotes: (skillId: number) => Promise<SkillNote[]>;
  /** 只传要改的字段：Cornell 与便签各存各的，不会互相覆盖 */
  saveNote: (skillId: number, unitKey: string, patch: { cornell?: string; sticky?: string }) => Promise<void>;
  /** 学习步骤完成勾选（服务端按 unit_key 存，和笔记同一个归属锚） */
  fetchProgress: (skillId: number) => Promise<string[]>;
  setUnitProgress: (skillId: number, unitKey: string, completed: boolean) => Promise<string[]>;
}

/** 当前在途的 JD 分析请求（取消用）。模块级：组件卸载 / 切页不丢 */
let analyzeAbort: AbortController | null = null;

export const useSkillStore = create<SkillState>((set) => ({
  skills: [],
  analyses: [],
  currentAnalysis: null,
  resources: [],
  questions: [],
  learningPlan: null,
  learningPlanSkillId: null,
  loadingPlan: false,
  planStartedAt: null,
  knowledgeGraph: null,
  graphSkillId: null,
  loadingGraph: false,
  notes: [],
  notesSkillId: null,
  loading: false,
  error: null,
  jdAnalyzeStartedAt: null,
  techQuestions: {},
  techQuestionsLoading: {},
  techQuestionsErrors: {},
  techQuestionsStartedAt: {},

  fetchSkills: async (category?: string) => {
    set({ loading: true, error: null });
    try {
      const url = category ? `/api/skills?category=${category}` : "/api/skills";
      const skills = await api.get<Skill[]>(url);
      set({ skills, loading: false });
    } catch (e) {
      set({ error: (e as Error).message, loading: false });
    }
  },

  addSkill: (data: SkillCreate) =>
    singleFlight(`skill:add:${JSON.stringify(data)}`, async () => {
      set({ loading: true, error: null });
      try {
        const skill = await api.post<Skill>("/api/skills", data);
        set((s) => ({ skills: [skill, ...s.skills], loading: false }));
        return skill;
      } catch (e) {
        set({ error: (e as Error).message, loading: false });
        throw e;
      }
    }),

  updateSkill: async (id: number, data: Partial<SkillCreate>) => {
    set({ loading: true, error: null });
    try {
      const updated = await api.put<Skill>(`/api/skills/${id}`, data);
      set((s) => ({
        skills: s.skills.map((sk) => (sk.id === id ? updated : sk)),
        loading: false,
      }));
    } catch (e) {
      set({ error: (e as Error).message, loading: false });
    }
  },

  moveSkillToCategory: async (id: number, category: string) => {
    const updated = await api.put<Skill>(`/api/skills/${id}`, { category });
    set((s) => ({ skills: s.skills.map((k) => (k.id === id ? updated : k)) }));
  },

  renameCategory: async (from: string, to: string) => {
    const cat = to === "未分类" ? "" : to;
    const targets = useSkillStore.getState().skills.filter((s) => (s.category || "未分类") === from);
    if (!targets.length) return;
    const updated = await Promise.all(
      targets.map((s) => api.put<Skill>(`/api/skills/${s.id}`, { category: cat })),
    );
    const byId = new Map(updated.map((u) => [u.id, u]));
    set((s) => ({ skills: s.skills.map((k) => byId.get(k.id) ?? k) }));
  },

  deleteSkill: async (id: number) => {
    set({ loading: true, error: null });
    try {
      await api.del(`/api/skills/${id}`);
      set((s) => ({
        skills: s.skills.filter((sk) => sk.id !== id),
        loading: false,
      }));
    } catch (e) {
      set({ error: (e as Error).message, loading: false });
    }
  },

  analyzeJD: (jdText: string, company = "", position = "", resumeId?: number) =>
    // 同一份 JD + 岗位参数在返回前只发一次：错误页「重新分析」连点会建出多条分析记录
    singleFlight(`jd:analyze:${jdText}|${company}|${position}|${resumeId ?? ""}`, async () => {
      const controller = new AbortController();
      analyzeAbort = controller;
      set({ loading: true, error: null, jdAnalyzeStartedAt: Date.now() });
      try {
        const result = await api.post<JDAnalysis>(
          "/api/jd/analyze",
          { jd_text: jdText, company, position, resume_id: resumeId ?? null },
          controller.signal,
        );
        set((s) => ({
          currentAnalysis: result,
          analyses: [{ id: result.id, company: result.company, position: result.position, title: result.title, resume_id: result.resume_id, created_at: result.created_at }, ...s.analyses],
          loading: false,
          jdAnalyzeStartedAt: null,
        }));
        return result;
      } catch (e) {
        // 用户主动取消不是错误：不回错误条，只收掉等待态
        const aborted = (e as Error).name === "AbortError";
        set({ error: aborted ? null : (e as Error).message, loading: false, jdAnalyzeStartedAt: null });
        throw e;
      } finally {
        if (analyzeAbort === controller) analyzeAbort = null;
      }
    }),

  cancelAnalyzeJD: () => {
    analyzeAbort?.abort();
    analyzeAbort = null;
  },

  fetchAnalyses: async () => {
    try {
      const analyses = await api.get<JDAnalysisListItem[]>("/api/jd/analyses");
      set({ analyses });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },

  fetchAnalysis: async (id: number) => {
    set({ loading: true, error: null });
    try {
      const analysis = await api.get<JDAnalysis>(`/api/jd/analyses/${id}`);
      set({ currentAnalysis: analysis, loading: false });
    } catch (e) {
      set({ error: (e as Error).message, loading: false });
    }
  },

  updateAnalysis: async (id: number, data: { title?: string; company?: string; position?: string }) => {
    set({ error: null });
    try {
      const updated = await api.put<JDAnalysis>(`/api/jd/analyses/${id}`, data);
      set((state) => ({
        currentAnalysis: state.currentAnalysis?.id === id ? updated : state.currentAnalysis,
        analyses: state.analyses.map((a) => a.id === id ? { ...a, ...data } : a),
      }));
    } catch (e) {
      set({ error: (e as Error).message });
      throw e;
    }
  },

  deleteAnalysis: async (id: number) => {
    set({ error: null });
    try {
      await api.del(`/api/jd/analyses/${id}`);
      set((state) => ({
        analyses: state.analyses.filter((a) => a.id !== id),
        currentAnalysis: state.currentAnalysis?.id === id ? null : state.currentAnalysis,
      }));
    } catch (e) {
      set({ error: (e as Error).message });
      throw e;
    }
  },

  loadTechQuestions: (techName: string, category: string, requiredLevel: string) =>
    singleFlight(`tech:questions:${techName}|${requiredLevel}`, async () => {
      // 已有内容（内存或服务端缓存）直接用，不再调 AI（空题列表不算已加载）
      const cached = useSkillStore.getState().techQuestions[techName]
        ?? await cacheGetJSON<SkillQuestions>(questionsCacheKey(techName, requiredLevel));
      if (cached && hasQuestions(cached) && !hasUnavailableField(cached)) {
        set((s) => {
          const errors = { ...s.techQuestionsErrors };
          delete errors[techName];
          return { techQuestions: { ...s.techQuestions, [techName]: cached }, techQuestionsErrors: errors };
        });
        return;
      }
      set((s) => ({
        techQuestionsLoading: { ...s.techQuestionsLoading, [techName]: true },
        techQuestionsErrors: { ...s.techQuestionsErrors, [techName]: "" },
        techQuestionsStartedAt: { ...s.techQuestionsStartedAt, [techName]: Date.now() },
      }));
      try {
        const resp = await fetch("/api/ai/skill-questions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tech_name: techName, category, required_level: requiredLevel }),
        });
        notifyIfUnauthorized(resp);
        if (!resp.ok) {
          set((s) => ({ techQuestionsErrors: { ...s.techQuestionsErrors, [techName]: "加载失败，请稍后重试" } }));
          return;
        }
        const data = (await resp.json()) as SkillQuestions;
        // 降级内容不当作已加载：显示内联错误 + 重试，避免「重新生成」死按钮
        if (hasUnavailableField(data)) {
          set((s) => ({ techQuestionsErrors: { ...s.techQuestionsErrors, [techName]: "AI 服务暂不可用，请稍后再试" } }));
        } else if (!hasQuestions(data)) {
          // 空结果不当已加载：进错误框带重试，也不写缓存（写进去就再也调不出 AI 了）
          set((s) => ({ techQuestionsErrors: { ...s.techQuestionsErrors, [techName]: "没生成出题目，请重试" } }));
        } else {
          set((s) => ({ techQuestions: { ...s.techQuestions, [techName]: data } }));
          void cacheSet(questionsCacheKey(techName, requiredLevel), JSON.stringify(data));
        }
      } catch {
        set((s) => ({ techQuestionsErrors: { ...s.techQuestionsErrors, [techName]: "加载失败，请稍后重试" } }));
      } finally {
        set((s) => ({
          techQuestionsLoading: { ...s.techQuestionsLoading, [techName]: false },
          techQuestionsStartedAt: { ...s.techQuestionsStartedAt, [techName]: null },
        }));
      }
    }),

  fetchResources: async (skillId: number) => {
    try {
      const resources = await api.get<LearningResource[]>(`/api/skills/${skillId}/resources`);
      set({ resources });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },

  addResource: (skillId: number, data: LearningResourceCreate) =>
    singleFlight(`skill:${skillId}:resource:${JSON.stringify(data)}`, async () => {
      try {
        const resource = await api.post<LearningResource>(`/api/skills/${skillId}/resources`, data);
        set((s) => ({ resources: [...s.resources, resource] }));
      } catch (e) {
        set({ error: (e as Error).message });
      }
    }),

  updateResource: async (skillId: number, resourceId: number, data: Partial<LearningResourceCreate>) => {
    try {
      const updated = await api.put<LearningResource>(`/api/skills/${skillId}/resources/${resourceId}`, data);
      set((s) => ({
        resources: s.resources.map((r) => (r.id === resourceId ? updated : r)),
      }));
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },

  deleteResource: async (skillId: number, resourceId: number) => {
    try {
      await api.del(`/api/skills/${skillId}/resources/${resourceId}`);
      set((s) => ({ resources: s.resources.filter((r) => r.id !== resourceId) }));
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },

  fetchQuestions: async (skillId: number) => {
    try {
      const questions = await api.get<InterviewQuestion[]>(`/api/skills/${skillId}/questions`);
      set({ questions });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },

  addQuestion: (skillId: number, data: InterviewQuestionCreate) =>
    singleFlight(`skill:${skillId}:question:${JSON.stringify(data)}`, async () => {
      try {
        const question = await api.post<InterviewQuestion>(`/api/skills/${skillId}/questions`, data);
        set((s) => ({ questions: [...s.questions, question] }));
      } catch (e) {
        set({ error: (e as Error).message });
      }
    }),

  updateQuestion: async (skillId: number, questionId: number, data: Partial<InterviewQuestionCreate>) => {
    try {
      const updated = await api.put<InterviewQuestion>(`/api/skills/${skillId}/questions/${questionId}`, data);
      set((s) => ({
        questions: s.questions.map((q) => (q.id === questionId ? updated : q)),
      }));
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },

  deleteQuestion: async (skillId: number, questionId: number) => {
    try {
      await api.del(`/api/skills/${skillId}/questions/${questionId}`);
      set((s) => ({ questions: s.questions.filter((q) => q.id !== questionId) }));
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },

  fetchLearningPlan: async (skillId: number) => {
    // GET 只负责拉取已落库的计划，不碰 loadingPlan：生成进行中（loadingPlan=true）时收起页面再展开，
    // 若这里把 loadingPlan 重置会导致按钮复活、用户重复触发生成（双 POST）
    try {
      const plan = await api.get<LearningPlan | null>(`/api/skills/${skillId}/learning-plan`);
      if (useSkillStore.getState().loadingPlan) return; // 生成中，不覆盖进行中的状态
      // 历史遗留的降级计划不进视图：退回输入表单，重新生成按钮保持可用
      if (plan && hasUnavailableField(plan)) {
        set({ learningPlan: null, learningPlanSkillId: skillId, error: "AI 服务暂不可用，请稍后再试" });
        return;
      }
      set({ learningPlan: plan, learningPlanSkillId: skillId, error: null });
    } catch (e) {
      if (!useSkillStore.getState().loadingPlan) set({ error: (e as Error).message });
    }
  },

  generateLearningPlan: async (skillId: number, requiredLevel: string, priorUnderstanding = "") => {
    if (useSkillStore.getState().loadingPlan) return; // 已在生成，防收起重开后的重复触发
    set({ loadingPlan: true, planStartedAt: Date.now(), error: null });
    try {
      const plan = await api.post<LearningPlan>(`/api/skills/${skillId}/learning-plan`, {
        required_level: requiredLevel,
        prior_understanding: priorUnderstanding,
      });
      // AI 不可用时会返回 HTTP 200 + 降级文案，把它当失败处理：
      // 退回输入表单（learningPlan=null），按钮留在原地可重试，重试时显示「生成中」反馈
      if (hasUnavailableField(plan)) {
        set({ learningPlan: null, learningPlanSkillId: skillId, error: "AI 服务暂不可用，请稍后再试", loadingPlan: false });
        return;
      }
      set({ learningPlan: plan, learningPlanSkillId: skillId, loadingPlan: false });
    } catch (e) {
      // 生成失败也退回输入表单：不留降级/旧计划在视图里卡住重试
      set({ learningPlan: null, learningPlanSkillId: skillId, error: (e as Error).message, loadingPlan: false });
    }
  },

  fetchGraph: async (skillId: number) => {
    try {
      const graph = await api.get<KnowledgeGraph | null>(`/api/skills/${skillId}/graph`);
      set({ knowledgeGraph: graph, graphSkillId: skillId });
      return graph;
    } catch (e) {
      set({ error: (e as Error).message });
      return null;
    }
  },

  generateGraph: async (skillId: number) => {
    if (useSkillStore.getState().loadingGraph) return; // 已在生成，防重复触发（一次要十几秒）
    set({ loadingGraph: true, error: null });
    try {
      const graph = await api.post<KnowledgeGraph>(`/api/skills/${skillId}/graph`, {});
      if (!graph.nodes.length) {
        set({ loadingGraph: false, error: "AI 服务暂不可用，请稍后再试" });
        return;
      }
      set({ knowledgeGraph: graph, graphSkillId: skillId, loadingGraph: false });
      // 列表里的 has_graph 是生成前拉的，本地先补上（立刻翻转 chip），再刷一次列表
      // 把 graph_summary 从服务端拿回来 —— 卡片正面的覆盖率只认服务端那一份
      set((s) => ({ skills: s.skills.map((k) => (k.id === skillId ? { ...k, has_graph: true } : k)) }));
      void useSkillStore.getState().fetchSkills();
    } catch (e) {
      set({ error: (e as Error).message, loadingGraph: false });
    }
  },

  saveSelfAssessment: async (skillId: number, ratings: Record<string, number>) => {
    const res = await api.put<{ ratings: Record<string, number> }>(
      `/api/skills/${skillId}/self-assessment`, { ratings },
    );
    set((s) => ({
      knowledgeGraph: s.graphSkillId === skillId && s.knowledgeGraph
        ? { ...s.knowledgeGraph, self_assessment: res.ratings }
        : s.knowledgeGraph,
    }));
    // 自评会改「已掌握」数，列表卡片的 graph_summary 得跟着更新（否则回列表还是旧数字）
    void useSkillStore.getState().fetchSkills();
  },

  syncQuestions: async (skillId: number) => {
    await api.post(`/api/skills/${skillId}/sync-questions`);
  },

  fetchNotes: async (skillId: number) => {
    try {
      const notes = await api.get<SkillNote[]>(`/api/skills/${skillId}/notes`);
      set({ notes, notesSkillId: skillId });
      return notes;
    } catch (e) {
      set({ error: (e as Error).message });
      return [];
    }
  },

  saveNote: async (skillId: number, unitKey: string, patch: { cornell?: string; sticky?: string }) => {
    // PUT 覆盖：自动保存每次覆盖前一版，同一块内容只留一条。
    // 只传 patch 里的字段，服务端保留另一字段（只改便签不会把 Cornell 冲成空）
    const saved = await api.put<SkillNote>(`/api/skills/${skillId}/notes`, {
      unit_key: unitKey, ...patch,
    });
    // 本地补上，省一次全量刷新（步骤环的分数直接读这个数组）
    set((s) => ({
      notes: [...s.notes.filter((n) => n.unit_key !== unitKey), saved],
      notesSkillId: skillId,
    }));
  },

  fetchProgress: async (skillId: number) => {
    try {
      const data = await api.get<{ completed_units: string[] }>(`/api/skills/${skillId}/progress`);
      return data.completed_units ?? [];
    } catch (e) {
      set({ error: (e as Error).message });
      return [];
    }
  },

  setUnitProgress: async (skillId: number, unitKey: string, completed: boolean) => {
    // 失败不吞：调用方要能区分「空列表」和「没写成」，否则会把勾选全清掉
    const data = await api.put<{ completed_units: string[] }>(`/api/skills/${skillId}/progress`, {
      unit_key: unitKey, completed,
    });
    return data.completed_units ?? [];
  },
}));
