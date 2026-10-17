import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../core/api/client", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    del: vi.fn(),
  },
}));

import { useQuizStore } from "../core/stores/quizStore";
import { api } from "../core/api/client";
import type { QuizSession, SessionListItem } from "../core/models/quiz";

function makeSession(over: Partial<SessionListItem> = {}): SessionListItem {
  return {
    id: 1,
    mode: "practice",
    status: "completed",
    score: 80,
    total_questions: 5,
    correct_count: 4,
    started_at: "2026-10-17T10:00:00",
    completed_at: "2026-10-17T10:10:00",
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useQuizStore.setState({ sessions: [], currentSession: null, loading: false, submitting: false, error: null });
});

describe("TC-STORE-QUIZ: 答题场次", () => {
  it("fetchSessions 从 GET /api/quiz/sessions 载入列表", async () => {
    vi.mocked(api.get).mockResolvedValue([makeSession({ id: 1 }), makeSession({ id: 2 })]);
    await useQuizStore.getState().fetchSessions();

    expect(api.get).toHaveBeenCalledWith("/api/quiz/sessions");
    expect(useQuizStore.getState().sessions.map((s) => s.id)).toEqual([1, 2]);
    expect(useQuizStore.getState().loading).toBe(false);
  });

  it("createSession POST 题目 id 并返回场次", async () => {
    const session: QuizSession = {
      id: 9,
      mode: "practice",
      question_ids: [3, 4],
      status: "in_progress",
      score: 0,
      total_questions: 2,
      correct_count: 0,
      started_at: "2026-10-17T10:00:00",
      completed_at: null,
    };
    vi.mocked(api.post).mockResolvedValue(session);

    const created = await useQuizStore.getState().createSession("practice", [3, 4]);
    expect(api.post).toHaveBeenCalledWith("/api/quiz/sessions", { mode: "practice", question_ids: [3, 4] });
    expect(created).toEqual(session);
  });

  it("deleteSession 调 DELETE 并从列表移除（GAP-1）", async () => {
    vi.mocked(api.del).mockResolvedValue(undefined);
    useQuizStore.setState({ sessions: [makeSession({ id: 1 }), makeSession({ id: 2 })] });

    await useQuizStore.getState().deleteSession(1);

    expect(api.del).toHaveBeenCalledWith("/api/quiz/sessions/1");
    expect(useQuizStore.getState().sessions.map((s) => s.id)).toEqual([2]);
    expect(useQuizStore.getState().error).toBeNull();
  });

  it("deleteSession 失败：记错误、不抛出，列表不动", async () => {
    vi.mocked(api.del).mockRejectedValue(new Error("404 Not Found"));
    useQuizStore.setState({ sessions: [makeSession({ id: 1 })] });

    await useQuizStore.getState().deleteSession(1);
    expect(useQuizStore.getState().sessions.map((s) => s.id)).toEqual([1]);
    expect(useQuizStore.getState().error).toBe("404 Not Found");
  });
});
