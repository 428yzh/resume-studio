import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock api client
vi.mock("../core/api/client", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    del: vi.fn(),
  },
}));

import { useJobStore, isJobsStale, STALE_MS } from "../core/stores/jobStore";
import { api } from "../core/api/client";
import type { Job, JobRefreshResult } from "../core/models/job";

function makeJob(over: Partial<Job> = {}): Job {
  return {
    id: 1,
    title: "前端工程师",
    company: "腾讯",
    city: "深圳",
    salary: "20-40K",
    experience: "3-5年",
    education: "本科",
    jd: "精通 React",
    url: "https://example.com/job/1",
    posted_at: null,
    created_at: new Date().toISOString(),
    ...over,
  };
}

function envelope(over: Partial<JobRefreshResult> = {}): JobRefreshResult {
  return {
    status: "ok",
    message: "搜到 1 条；保留 1 条",
    jobs: [makeJob({ id: 3 })],
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // 显式置 null：zustand setState 是浅合并，漏了会把上个用例的 notice/error 带进来
  useJobStore.setState({ jobs: [], loading: false, refreshing: false, error: null, notice: null });
});

describe("TC-STORE-JOB-001: JobStore fetch jobs", () => {
  it("should load jobs from GET /api/jobs", async () => {
    const mockJobs = [makeJob({ id: 1 }), makeJob({ id: 2, title: "后端工程师" })];
    vi.mocked(api.get).mockResolvedValue(mockJobs);

    await useJobStore.getState().fetchJobs();
    expect(api.get).toHaveBeenCalledWith("/api/jobs");
    expect(useJobStore.getState().jobs.length).toBe(2);
    expect(useJobStore.getState().loading).toBe(false);
  });

  it("fetch 不清 notice（它是挂载自动刷新的门控标记）", async () => {
    useJobStore.setState({ notice: "没搜到 30 天内的岗位" });
    vi.mocked(api.get).mockResolvedValue([]);

    await useJobStore.getState().fetchJobs();
    expect(useJobStore.getState().notice).toBe("没搜到 30 天内的岗位");
  });
});

describe("TC-STORE-JOB-002: JobStore refresh jobs（ok 信封）", () => {
  it("should post refresh and store new jobs + notice", async () => {
    vi.mocked(api.post).mockResolvedValue(envelope());

    await useJobStore.getState().refreshJobs();
    expect(api.post).toHaveBeenCalledWith("/api/jobs/refresh");
    const s = useJobStore.getState();
    expect(s.jobs.length).toBe(1);
    expect(s.refreshing).toBe(false);
    expect(s.notice).toBe("搜到 1 条；保留 1 条");
    expect(s.error).toBeNull();
  });
});

describe("TC-STORE-JOB-003: isJobsStale staleness", () => {
  it("empty jobs → stale", () => {
    expect(isJobsStale([])).toBe(true);
  });

  it("fresh jobs → not stale", () => {
    const fresh = [makeJob({ created_at: new Date(Date.now() - 60_000).toISOString() })];
    expect(isJobsStale(fresh)).toBe(false);
  });

  it("jobs older than STALE_MS → stale", () => {
    const old = [makeJob({ created_at: new Date(Date.now() - STALE_MS - 60_000).toISOString() })];
    expect(isJobsStale(old)).toBe(true);
  });
});

describe("TC-STORE-JOB-004: refresh error 信封 —— 报错但不丢缓存、不抛", () => {
  it("error 信封：error=message、jobs 保留旧缓存、notice 清空", async () => {
    const cached = [makeJob({ id: 9, title: "旧岗位" })];
    useJobStore.setState({ jobs: cached, notice: "上一次的统计" });
    vi.mocked(api.post).mockResolvedValue(envelope({ status: "error", message: "AI 服务未配置，请设置 DEEPSEEK_API_KEY", jobs: cached }));

    // 不再 rethrow：调用方（按钮 / 挂载 effect）没人接
    await expect(useJobStore.getState().refreshJobs()).resolves.toBeUndefined();
    const s = useJobStore.getState();
    expect(s.error).toBe("AI 服务未配置，请设置 DEEPSEEK_API_KEY");
    expect(s.notice).toBeNull();
    expect(s.jobs[0].title).toBe("旧岗位");
    expect(s.refreshing).toBe(false);
  });
});

describe("TC-STORE-JOB-005: refresh empty 信封 —— 清空缓存 + notice 说明", () => {
  it("empty 信封：jobs 清空、notice=message、error 为空", async () => {
    useJobStore.setState({ jobs: [makeJob({ id: 9 })] });
    vi.mocked(api.post).mockResolvedValue(envelope({ status: "empty", message: "没搜到 30 天内的岗位", jobs: [] }));

    await useJobStore.getState().refreshJobs();
    const s = useJobStore.getState();
    expect(s.jobs).toEqual([]);
    expect(s.notice).toBe("没搜到 30 天内的岗位");
    expect(s.error).toBeNull();
  });
});

describe("TC-STORE-JOB-006: refresh 网络失败（信封之外的异常）", () => {
  it("api.post reject：error 有值、jobs 不动、不抛", async () => {
    useJobStore.setState({ jobs: [makeJob({ id: 9 })] });
    vi.mocked(api.post).mockRejectedValue(new Error("Failed to fetch"));

    await expect(useJobStore.getState().refreshJobs()).resolves.toBeUndefined();
    const s = useJobStore.getState();
    expect(s.error).toBe("Failed to fetch");
    expect(s.jobs.length).toBe(1);
    expect(s.refreshing).toBe(false);
  });
});

describe("TC-STORE-JOB-007: refresh 并发守卫（StrictMode 双跑只搜一次）", () => {
  it("连续两次不 await → api.post 只调一次", async () => {
    vi.mocked(api.post).mockResolvedValue(envelope());

    const first = useJobStore.getState().refreshJobs();
    const second = useJobStore.getState().refreshJobs();
    await Promise.all([first, second]);

    expect(api.post).toHaveBeenCalledTimes(1);
  });
});
