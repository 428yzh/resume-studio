import { describe, it, expect, beforeEach } from "vitest";
import { cacheGet, cacheSet, cacheGetJSON, questionsCacheKey, hasQuestions } from "../core/services/localCache";

describe("TC-CACHE: localStorage 缓存信封", () => {
  beforeEach(() => localStorage.clear());

  it("存读往返；键固定（JD 技能题缓存键别改名，老缓存认它）", () => {
    const key = questionsCacheKey("React", "熟悉");
    expect(key).toBe("jd_questions__React__熟悉");

    cacheSet(key, "hello");
    expect(cacheGet(key)).toBe("hello");
  });

  it("结构化值来回一趟仍是原对象；读不到返回 null", () => {
    cacheSet("k", JSON.stringify({ questions: [{ question: "Q" }] }));
    expect(cacheGetJSON<{ questions: { question: string }[] }>("k")).toEqual({ questions: [{ question: "Q" }] });
    expect(cacheGetJSON("缺失的键")).toBeNull();
  });

  it("旧格式（直接存原文）与非 JSON 内容：cacheGet 原样返回，cacheGetJSON 当没缓存", () => {
    localStorage.setItem("legacy", "纯文本");
    expect(cacheGet("legacy")).toBe("纯文本");
    expect(cacheGetJSON("legacy")).toBeNull();
  });

  it("hasQuestions：空题列表不算「已加载」—— 否则缓存分支永久命中，再点也不再调 AI", () => {
    expect(hasQuestions({ questions: [] })).toBe(false);
    expect(hasQuestions({})).toBe(false);
    expect(hasQuestions(null)).toBe(false);
    expect(hasQuestions(undefined)).toBe(false);
    expect(hasQuestions({ questions: [{ question: "Q" }] })).toBe(true);
  });
});
