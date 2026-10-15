import { create } from "zustand";
import { api } from "@core/api/client";
import type { Job, JobRefreshResult } from "@core/models/job";

export const STALE_MS = 24 * 60 * 60 * 1000; // 岗位缓存过期时间：24h

interface JobState {
  jobs: Job[];
  loading: boolean;
  refreshing: boolean;
  error: string | null; // 红色：失败
  notice: string | null; // 灰色：搜索成功但值得说明（统计文案 / 没搜到）

  fetchJobs: () => Promise<void>;
  refreshJobs: () => Promise<void>;
}

export const useJobStore = create<JobState>((set, get) => ({
  jobs: [],
  loading: false,
  refreshing: false,
  error: null,
  notice: null,

  fetchJobs: async () => {
    set({ loading: true, error: null });
    try {
      const jobs = await api.get<Job[]>("/api/jobs");
      // 不动 notice：它同时是「本次会话已刷新过」的门控标记（JobRecommend 挂载时用）
      set({ jobs, loading: false });
    } catch (e) {
      set({ error: (e as Error).message, loading: false });
    }
  },

  refreshJobs: async () => {
    if (get().refreshing) return; // 并发守卫：StrictMode 双跑 / 双击只发一次搜索
    set({ refreshing: true, error: null });
    try {
      const res = await api.post<JobRefreshResult>("/api/jobs/refresh");
      set({
        jobs: res.jobs,
        refreshing: false,
        error: res.status === "error" ? res.message : null,
        notice: res.status === "error" ? null : res.message,
      });
    } catch (e) {
      // 后端不可达（信封之外的网络失败）：保留现有列表，只报错
      set({ error: (e as Error).message, refreshing: false });
    }
  },
}));

/** 缓存是否过期：无岗位或最新岗位超过 24h 需要刷新 */
export function isJobsStale(jobs: Job[]): boolean {
  if (jobs.length === 0) return true;
  const latest = Math.max(...jobs.map((j) => new Date(j.created_at).getTime()));
  return Date.now() - latest > STALE_MS;
}
