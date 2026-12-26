import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../core/api/client", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    del: vi.fn(),
  },
}));

import { useTruthStore } from "../core/stores/truthStore";
import { api } from "../core/api/client";
import type { CrawlJob } from "../core/models/truth";

function job(over: Partial<CrawlJob> = {}): CrawlJob {
  return {
    id: "j1",
    status: "running",
    stage: "fetching",
    total: 5,
    processed: 1,
    questions: 3,
    failed: 0,
    ai_ms: 0,
    ai_calls: 0,
    message: "",
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useTruthStore.setState({
    questions: [], total: 0, companies: [], techTags: [],
    filters: { company: "", tech: "", q: "", favorite: false, familiar: false },
    loading: false, error: null,
    posts: [], postsLoading: false, postDetail: null, postDetailLoading: false, postDetailError: null,
    job: null, jobStarting: false, jobError: null,
  });
});

describe("TC-STORE-TRUTH-001: fetchQuestions 拼筛选参数", () => {
  it("company / tech / q / favorite 进 query，limit 固定 500", async () => {
    vi.mocked(api.get).mockResolvedValue({ items: [], total: 0, companies: [], tech_tags: [] });

    await useTruthStore.getState().fetchQuestions({ company: "字节跳动", tech: "前端", q: "  react ", favorite: true });
    const url = String(vi.mocked(api.get).mock.calls[0][0]);
    expect(url).toContain("/api/truth/questions?");
    expect(url).toContain("company=%E5%AD%97%E8%8A%82%E8%B7%B3%E5%8A%A8");
    expect(url).toContain("q=react");
    expect(url).toContain("favorite=true");
    expect(url).toContain("limit=500");
    expect(useTruthStore.getState().filters.company).toBe("字节跳动");
  });
});

describe("TC-STORE-TRUTH-002: 慢响应不盖掉新筛选", () => {
  it("先发的请求后返回 → 丢弃，保留后发的结果", async () => {
    let resolveFirst!: (v: unknown) => void;
    vi.mocked(api.get)
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValueOnce({ items: [{ id: 2, question: "新" }], total: 1, companies: [], tech_tags: [] });

    const first = useTruthStore.getState().fetchQuestions({ company: "A" });
    const second = useTruthStore.getState().fetchQuestions({ company: "B" });
    await second;
    resolveFirst({ items: [{ id: 1, question: "旧" }], total: 1, companies: [], tech_tags: [] });
    await first;

    expect(useTruthStore.getState().questions[0].question).toBe("新");
  });
});

describe("TC-STORE-TRUTH-003: 抓取任务", () => {
  it("startCrawl 单飞：并发只 POST 一次", async () => {
    vi.mocked(api.post).mockResolvedValue(job());

    const [a, b] = await Promise.all([
      useTruthStore.getState().startCrawl({ company: "", tech: "前端", limit: 3 }),
      useTruthStore.getState().startCrawl({ company: "", tech: "前端", limit: 3 }),
    ]);

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(a?.id).toBe("j1");
    expect(b).toBeNull();
  });

  it("pollJob 结束 → 顺手刷新题目和题库", async () => {
    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (url.startsWith("/api/truth/refresh/")) return job({ status: "done" });
      if (url.startsWith("/api/truth/questions")) return { items: [], total: 0, companies: [], tech_tags: [] };
      return [];
    });

    const done = await useTruthStore.getState().pollJob("j1");
    expect(done?.status).toBe("done");
    const urls = vi.mocked(api.get).mock.calls.map(([u]) => String(u));
    expect(urls.some((u) => u.startsWith("/api/truth/questions"))).toBe(true);
    expect(urls).toContain("/api/truth/posts");
  });

  it("pollJob 失败 → 任务置 error 停止轮询，不抛", async () => {
    useTruthStore.setState({ job: job() });
    vi.mocked(api.get).mockRejectedValue(new Error("抓取任务不存在"));

    await expect(useTruthStore.getState().pollJob("j1")).resolves.toBeNull();
    const s = useTruthStore.getState();
    expect(s.job?.status).toBe("error");
    expect(s.job?.message).toBe("抓取任务不存在");
  });

  it("resetJob 清掉任务和错误", () => {
    useTruthStore.setState({ job: job({ status: "error" }), jobError: "x" });
    useTruthStore.getState().resetJob();
    expect(useTruthStore.getState().job).toBeNull();
    expect(useTruthStore.getState().jobError).toBeNull();
  });
});
