import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../core/api/client", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
}));

import { api } from "../core/api/client";
import {
  cacheGet, cacheSet, cacheDel, cacheGetJSON,
  explainCacheKey, topicCacheKey, promptsCacheKey, topicsCacheKey,
  questionsCacheKey, hasQuestions, resourcesCacheKey, appendResources,
} from "../core/services/localCache";

const mockGet = api.get as ReturnType<typeof vi.fn>;
const mockPut = api.put as ReturnType<typeof vi.fn>;
const mockDel = api.del as ReturnType<typeof vi.fn>;

beforeEach(() => vi.clearAllMocks());

describe("TC-CACHE: 服务端 AI 结果缓存", () => {
  it("cacheGet 读服务端并按 URL 编码 key；null 原样返回", async () => {
    mockGet.mockResolvedValue({ value: "讲解正文" });
    expect(await cacheGet("explain__1__step2")).toBe("讲解正文");
    expect(mockGet).toHaveBeenCalledWith("/api/ai/cache?key=explain__1__step2");

    mockGet.mockResolvedValue({ value: null });
    expect(await cacheGet("missing")).toBeNull();
  });

  it("服务端不可达：当没缓存，不抛", async () => {
    mockGet.mockRejectedValue(new Error("network"));
    expect(await cacheGet("k")).toBeNull();
  });

  it("cacheSet PUT {key, value}；写失败静默", async () => {
    mockPut.mockResolvedValue(undefined);
    await cacheSet("k", "v");
    expect(mockPut).toHaveBeenCalledWith("/api/ai/cache", { key: "k", value: "v" });

    mockPut.mockRejectedValue(new Error("413"));
    await expect(cacheSet("k", "v")).resolves.toBeUndefined();
  });

  it("cacheDel 调 DELETE", async () => {
    mockDel.mockResolvedValue(undefined);
    await cacheDel("k");
    expect(mockDel).toHaveBeenCalledWith("/api/ai/cache?key=k");
  });

  it("结构化值来回一趟仍是原对象；坏 JSON 当没缓存", async () => {
    mockGet.mockResolvedValue({ value: JSON.stringify({ questions: [{ question: "Q" }] }) });
    expect(await cacheGetJSON<{ questions: { question: string }[] }>("k"))
      .toEqual({ questions: [{ question: "Q" }] });

    mockGet.mockResolvedValue({ value: "not-json" });
    expect(await cacheGetJSON("k")).toBeNull();
  });

  it("键固定（前后端共用这套名字，别改名）", () => {
    expect(explainCacheKey(3, 2)).toBe("explain_v3__3__step2");
    expect(topicCacheKey(3, 2, "闭包")).toBe("topic_v3__3__step2__闭包");
    expect(promptsCacheKey(3, 2)).toBe("cornell_prompts_v4__3__step2");
    expect(topicsCacheKey(3, 2)).toBe("explain_topics_v2__3__step2");
    expect(resourcesCacheKey(3, 2)).toBe("resources__3__step2");
    expect(resourcesCacheKey(3, 2, "闭包")).toBe("resources__3__step2__闭包");
    expect(questionsCacheKey("React", "熟悉")).toBe("jd_questions__React__熟悉");
  });

  it("appendResources：资源块拼到末尾；旧缓存已有资源块时绝不追加第二份", () => {
    const block = "\n\n---\n\n## 参考资源\n\n- [文章](https://a.com)";
    expect(appendResources("## 正文", block)).toBe("## 正文" + block);
    expect(appendResources("## 正文", "")).toBe("## 正文");
    // 旧缓存（资源曾经内联在讲解里）→ 原样返回
    expect(appendResources("## 正文" + block, block)).toBe("## 正文" + block);
  });

  it("hasQuestions：空题列表不算「已加载」—— 否则缓存分支永久命中，再点也不再调 AI", () => {
    expect(hasQuestions({ questions: [] })).toBe(false);
    expect(hasQuestions({})).toBe(false);
    expect(hasQuestions(null)).toBe(false);
    expect(hasQuestions(undefined)).toBe(false);
    expect(hasQuestions({ questions: [{ question: "Q" }] })).toBe(true);
  });
});
