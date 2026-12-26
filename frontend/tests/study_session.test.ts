import { describe, expect, it } from "vitest";
import {
  scopeForRoute, segmentSeconds, STUDY_IDLE_MS, STUDY_MAX_SECONDS,
} from "@core/services/studySession";

const now = 1_000_000_000_000;

function seg(over: Partial<Parameters<typeof segmentSeconds>[0]> = {}) {
  return segmentSeconds({
    now,
    start: now - 30_000,
    lastActivity: now - 1_000,
    visible: true,
    ...over,
  });
}

describe("学习板块路由", () => {
  it("单元 / 技能 / 题库 / 费曼 / 简历 / JD 各自成桶", () => {
    expect(scopeForRoute("/skills/27")).toEqual({ key: "skill:27", label: "技能" });
    expect(scopeForRoute("/skills")).toEqual({ key: "skills", label: "技能库" });
    expect(scopeForRoute("/quiz/questions/3")).toEqual({ key: "quiz", label: "面试题库" });
    expect(scopeForRoute("/feynman/12")).toEqual({ key: "feynman:12", label: "费曼房间" });
    expect(scopeForRoute("/feynman")).toEqual({ key: "feynman", label: "费曼学习" });
    expect(scopeForRoute("/resumes/5")).toEqual({ key: "resume:5", label: "简历" });
    expect(scopeForRoute("/resumes")).toEqual({ key: "resume", label: "简历列表" });
    expect(scopeForRoute("/jd")).toEqual({ key: "jd", label: "JD 分析" });
  });

  it("记录页 / 管理后台不算学习时间", () => {
    expect(scopeForRoute("/study")).toBeNull();
    expect(scopeForRoute("/admin")).toBeNull();
  });
});

describe("会话时长", () => {
  it("可见 + 活跃 30 秒 → 30", () => {
    expect(seg()).toBe(30);
  });

  it("后台 / 超过 5 分钟没交互 / 不足 5 秒 → 不计", () => {
    expect(seg({ visible: false })).toBeNull();
    expect(seg({ lastActivity: now - STUDY_IDLE_MS - 1 })).toBeNull();
    expect(seg({ lastActivity: now - STUDY_IDLE_MS })).toBe(30);
    expect(seg({ start: now - 4_000 })).toBeNull();
  });

  it("停在一段太久也最多 120 秒（服务端同样截断）", () => {
    expect(seg({ start: now - 15 * 60_000 })).toBe(STUDY_MAX_SECONDS);
  });
});
