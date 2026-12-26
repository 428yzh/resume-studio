import { create } from "zustand";
import { api } from "@core/api/client";
import type {
  CrawlJob,
  CrawlRequest,
  TruthFilters,
  TruthPost,
  TruthPostDetail,
  TruthQuestion,
  TruthQuestionList,
} from "@core/models/truth";

const EMPTY_FILTERS: TruthFilters = {
  company: "", tech: "", q: "", favorite: false, familiar: false,
};

function queryString(filters: TruthFilters): string {
  const params = new URLSearchParams();
  if (filters.company) params.set("company", filters.company);
  if (filters.tech) params.set("tech", filters.tech);
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.favorite) params.set("favorite", "true");
  if (filters.familiar) params.set("familiar", "true");
  params.set("limit", "500");
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

// 只采纳最后一次请求的结果：连续点筛选时，先发的慢响应不能盖掉后发的
let fetchSeq = 0;

interface TruthState {
  questions: TruthQuestion[];
  total: number;
  companies: { name: string; count: number }[];
  techTags: { name: string; count: number }[];
  filters: TruthFilters;
  loading: boolean;
  error: string | null;

  posts: TruthPost[];
  postsLoading: boolean;
  postDetail: TruthPostDetail | null;
  postDetailLoading: boolean;
  postDetailError: string | null;

  job: CrawlJob | null;
  jobStarting: boolean;
  jobError: string | null;

  fetchQuestions: (patch?: Partial<TruthFilters>) => Promise<void>;
  setQuestionState: (id: number, patch: {
    favorite?: boolean;
    familiar?: boolean;
    note?: string;
    review_rating?: "again" | "hard" | "good" | "easy";
  }) => Promise<void>;
  fetchPosts: () => Promise<void>;
  fetchPostDetail: (id: number) => Promise<void>;
  clearPostDetail: () => void;
  startCrawl: (req: CrawlRequest) => Promise<CrawlJob | null>;
  pollJob: (id: string) => Promise<CrawlJob | null>;
  cancelCrawl: () => Promise<void>;
  resetJob: () => void;
}

export const useTruthStore = create<TruthState>((set, get) => ({
  questions: [],
  total: 0,
  companies: [],
  techTags: [],
  filters: { ...EMPTY_FILTERS },
  loading: false,
  error: null,

  posts: [],
  postsLoading: false,
  postDetail: null,
  postDetailLoading: false,
  postDetailError: null,

  job: null,
  jobStarting: false,
  jobError: null,

  fetchQuestions: async (patch) => {
    const filters = { ...get().filters, ...(patch || {}) };
    const seq = ++fetchSeq;
    set({ filters, loading: true, error: null });
    try {
      const data = await api.get<TruthQuestionList>(`/api/truth/questions${queryString(filters)}`);
      if (seq !== fetchSeq) return;
      set({
        questions: data.items,
        total: data.total,
        companies: data.companies,
        techTags: data.tech_tags,
        loading: false,
      });
    } catch (e) {
      if (seq !== fetchSeq) return;
      set({ error: (e as Error).message, loading: false });
    }
  },

  setQuestionState: async (id, patch) => {
    const updated = await api.put<TruthQuestion>(`/api/truth/questions/${id}/state`, patch);
    set((state) => ({
      questions: state.questions.map((q) => (q.id === id ? updated : q)),
      postDetail: state.postDetail
        ? {
            ...state.postDetail,
            questions: state.postDetail.questions.map((q) => (q.id === id ? updated : q)),
          }
        : state.postDetail,
    }));
  },

  fetchPosts: async () => {
    set({ postsLoading: true });
    try {
      const posts = await api.get<TruthPost[]>("/api/truth/posts");
      set({ posts, postsLoading: false });
    } catch (e) {
      set({ postDetailError: (e as Error).message, postsLoading: false });
    }
  },

  fetchPostDetail: async (id) => {
    set({ postDetail: null, postDetailLoading: true, postDetailError: null });
    try {
      const detail = await api.get<TruthPostDetail>(`/api/truth/posts/${id}`);
      set({ postDetail: detail, postDetailLoading: false });
    } catch (e) {
      set({ postDetail: null, postDetailError: (e as Error).message, postDetailLoading: false });
    }
  },

  clearPostDetail: () => set({ postDetail: null, postDetailError: null }),

  startCrawl: async (req) => {
    if (get().jobStarting) return null;
    set({ jobStarting: true, jobError: null });
    try {
      const job = await api.post<CrawlJob>("/api/truth/refresh", req);
      set({ job, jobStarting: false });
      return job;
    } catch (e) {
      set({ jobError: (e as Error).message, jobStarting: false });
      return null;
    }
  },

  pollJob: async (id) => {
    try {
      const job = await api.get<CrawlJob>(`/api/truth/refresh/${id}`);
      set({ job });
      if (job.status !== "running") {
        // 任务结束时把库刷新一次，用户回到题目页看到的就是新数据
        void get().fetchQuestions();
        void get().fetchPosts();
      }
      return job;
    } catch (e) {
      // 任务丢了（后端重启 / 404）：停止轮询并告诉用户，不要 1.2 秒一次打 404
      const current = get().job;
      set({
        job: current ? { ...current, status: "error", message: (e as Error).message } : null,
        jobError: (e as Error).message,
      });
      return null;
    }
  },

  cancelCrawl: async () => {
    const job = get().job;
    if (!job || job.status !== "running") return;
    try {
      await api.del(`/api/truth/refresh/${job.id}`);
    } catch (e) {
      set({ jobError: (e as Error).message });
    }
  },

  resetJob: () => set({ job: null, jobError: null }),
}));
