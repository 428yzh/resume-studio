import { describe, expect, it } from "vitest";
import { buildRounds, timeAgo, unitKeyForTopic } from "@core/services/feynmanRoom";
import type { FeynmanMessage, RubricEvidence } from "@core/models/feynman";

function msg(id: number, role: "user" | "ai"): FeynmanMessage {
  return { id, role, content: `${role}-${id}`, level: null, action: "socratic", created_at: "2026-10-31T00:00:00Z" };
}

function ev(id: number, messageId: number | null, dimension: RubricEvidence["dimension"]): RubricEvidence {
  return {
    id,
    message_id: messageId,
    node_id: "1",
    dimension,
    score: 0.6,
    evidence: ["原话"],
    judge_reason: "",
    missing: [],
    follow_up: [],
    confidence: "high",
    created_at: "2026-10-31T00:00:00Z",
  };
}

describe("buildRounds", () => {
  it("把一轮讲解后的多条房间回应挂在同一轮", () => {
    const rounds = buildRounds([msg(1, "user"), msg(2, "ai"), msg(3, "ai")]);
    expect(rounds).toHaveLength(1);
    expect(rounds[0].index).toBe(1);
    expect(rounds[0].user?.id).toBe(1);
    expect(rounds[0].notes.map((m) => m.id)).toEqual([2, 3]);
  });

  it("连续两次讲解各开一轮", () => {
    const rounds = buildRounds([msg(1, "user"), msg(2, "ai"), msg(3, "user"), msg(4, "ai")]);
    expect(rounds.map((r) => r.user?.id ?? null)).toEqual([1, 3]);
    expect(rounds[1].notes.map((m) => m.id)).toEqual([4]);
  });

  it("AI 先开口时占一轮无讲解的回应", () => {
    const rounds = buildRounds([msg(1, "ai"), msg(2, "user"), msg(3, "ai")]);
    expect(rounds).toHaveLength(2);
    expect(rounds[0].user).toBeNull();
    expect(rounds[0].notes.map((m) => m.id)).toEqual([1]);
    expect(rounds[1].user?.id).toBe(2);
  });

  it("空消息列表返回空轮次", () => {
    expect(buildRounds([])).toEqual([]);
  });

  it("五维证据按 message_id 挂到对应的讲解轮", () => {
    const rounds = buildRounds(
      [msg(1, "user"), msg(2, "ai"), msg(3, "user"), msg(4, "ai")],
      [ev(10, 1, "accuracy"), ev(11, 1, "causality"), ev(12, 3, "boundary")],
    );
    expect(rounds[0].evidence.map((e) => e.id)).toEqual([10, 11]);
    expect(rounds[1].evidence.map((e) => e.id)).toEqual([12]);
  });

  it("游离证据（message_id 为空 / 对不上）不挂任何一轮", () => {
    const rounds = buildRounds([msg(1, "user"), msg(2, "ai")], [ev(10, null, "accuracy"), ev(11, 99, "transfer")]);
    expect(rounds[0].evidence).toEqual([]);
  });
});

describe("timeAgo", () => {
  const now = Date.parse("2026-10-31T12:00:00Z");

  it("按分钟 / 小时 / 昨天 / 天分档", () => {
    expect(timeAgo("2026-10-31T11:59:30Z", now)).toBe("刚刚");
    expect(timeAgo("2026-10-31T11:30:00Z", now)).toBe("30 分钟前");
    expect(timeAgo("2026-10-31T09:00:00Z", now)).toBe("3 小时前");
    expect(timeAgo("2026-10-30T09:00:00Z", now)).toBe("昨天");
    expect(timeAgo("2026-10-28T12:00:00Z", now)).toBe("3 天前");
  });

  it("非法时间返回空串，未来时间按刚刚", () => {
    expect(timeAgo("not-a-date", now)).toBe("");
    expect(timeAgo("2026-11-01T00:00:00Z", now)).toBe("刚刚");
  });
});

describe("unitKeyForTopic", () => {
  const plan = { steps: [
    { node_ids: ["1"] },
    { node_ids: ["2", "3"] },
  ] };

  it("主题属于哪个单元，就用该单元的 node_ids 作为会话键", () => {
    expect(unitKeyForTopic(plan, "1")).toBe("1");
    expect(unitKeyForTopic(plan, "3")).toBe("2,3");
  });

  it("没有计划时退回主题 id；没有主题时为空", () => {
    expect(unitKeyForTopic(null, "1")).toBe("1");
    expect(unitKeyForTopic(plan, null)).toBe("");
  });
});
