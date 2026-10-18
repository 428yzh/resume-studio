import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../core/api/client", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    del: vi.fn(),
  },
  notifyIfUnauthorized: vi.fn(),
}));

import { useInterviewStore } from "../core/stores/interviewStore";
import { api } from "../core/api/client";
import type { MockInterview, InterviewListItem } from "../core/models/mockInterview";

function makeSession(over: Partial<MockInterview> = {}): MockInterview {
  return {
    id: 1,
    jd_analysis_id: null,
    position: "后端",
    company: "ACME",
    status: "in_progress",
    interview_type: "comprehensive",
    difficulty_level: "mid",
    overall_feedback: null,
    summary_score: null,
    started_at: "2026-10-18T10:00:00",
    completed_at: null,
    messages: [
      {
        id: 1,
        role: "ai",
        content: "请介绍一下你自己",
        question_type: "opening",
        metadata_json: {},
        created_at: "2026-10-18T10:00:00",
      },
    ],
    ...over,
  };
}

function makeListItem(over: Partial<InterviewListItem> = {}): InterviewListItem {
  return {
    id: 1,
    jd_analysis_id: null,
    position: "后端",
    company: "ACME",
    status: "in_progress",
    interview_type: "comprehensive",
    difficulty_level: "mid",
    summary_score: null,
    total_questions: 0,
    started_at: "2026-10-18T10:00:00",
    completed_at: null,
    ...over,
  };
}

/** 把若干 SSE 事件拼成一个可读流响应 */
function sseResponse(events: object[]) {
  const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
  return { ok: true, body } as unknown as Response;
}

beforeEach(() => {
  vi.clearAllMocks();
  useInterviewStore.setState({
    sessions: [],
    currentSession: null,
    streamingContent: "",
    streamingScore: null,
    currentDifficulty: null,
    isStreaming: false,
    loading: false,
    error: null,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TC-STORE-MI: 模拟面试会话", () => {
  it("startInterview POST 请求并设为当前会话", async () => {
    const session = makeSession();
    vi.mocked(api.post).mockResolvedValue(session);

    const got = await useInterviewStore.getState().startInterview({ position: "后端", company: "ACME" });

    expect(api.post).toHaveBeenCalledWith("/api/mock-interview/start", { position: "后端", company: "ACME" });
    expect(got).toBe(session);
    expect(useInterviewStore.getState().currentSession).toBe(session);
    expect(useInterviewStore.getState().loading).toBe(false);
  });

  it("startInterview 失败：记错误并抛给调用方", async () => {
    vi.mocked(api.post).mockRejectedValue(new Error("500 Internal Server Error"));

    await expect(useInterviewStore.getState().startInterview({})).rejects.toThrow("500");
    expect(useInterviewStore.getState().error).toBe("500 Internal Server Error");
    expect(useInterviewStore.getState().loading).toBe(false);
  });

  it("fetchSessions 按状态拼查询串；deleteInterview 从列表移除", async () => {
    vi.mocked(api.get).mockResolvedValue([makeListItem({ id: 1 }), makeListItem({ id: 2 })]);
    await useInterviewStore.getState().fetchSessions("completed");
    expect(api.get).toHaveBeenCalledWith("/api/mock-interview/list?status=completed");
    expect(useInterviewStore.getState().sessions.map((s) => s.id)).toEqual([1, 2]);

    vi.mocked(api.del).mockResolvedValue(undefined);
    await useInterviewStore.getState().deleteInterview(1);
    expect(api.del).toHaveBeenCalledWith("/api/mock-interview/1");
    expect(useInterviewStore.getState().sessions.map((s) => s.id)).toEqual([2]);
  });

  it("endInterview 返回综合评价并更新当前会话", async () => {
    const completed = makeSession({ status: "completed", summary_score: 85 });
    vi.mocked(api.post).mockResolvedValue(completed);

    const got = await useInterviewStore.getState().endInterview(1);
    expect(api.post).toHaveBeenCalledWith("/api/mock-interview/1/end");
    expect(got.summary_score).toBe(85);
    expect(useInterviewStore.getState().currentSession).toBe(completed);
  });

  it("askQuestion 解析 SSE：评分、难度调整、回复拼接，末尾追加 AI 消息", async () => {
    useInterviewStore.setState({ currentSession: makeSession() });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sseResponse([
          { type: "evaluation", score: 9, feedback: "很好" },
          { type: "difficulty_change", from: "mid", to: "senior" },
          { type: "response", content: "下一题：" },
          { type: "response", content: "讲讲缓存" },
          { type: "done", content: "", done: true },
        ])
      )
    );

    await useInterviewStore.getState().askQuestion(1, "我的回答");

    const state = useInterviewStore.getState();
    expect(state.streamingScore).toEqual({ score: 9, feedback: "很好" });
    expect(state.currentDifficulty).toBe("senior");
    expect(state.currentSession?.difficulty_level).toBe("senior");
    expect(state.isStreaming).toBe(false);
    expect(state.streamingContent).toBe("");
    const msgs = state.currentSession!.messages;
    expect(msgs.map((m) => m.role)).toEqual(["ai", "user", "ai"]);
    expect(msgs[1].metadata_json).toEqual({ score: 9, feedback: "很好" });
    expect(msgs[2].content).toBe("下一题：讲讲缓存");
  });

  it("askQuestion 收到降级文案：转入错误态，不追加 AI 消息", async () => {
    useInterviewStore.setState({ currentSession: makeSession() });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sseResponse([
          { type: "response", content: "AI 服务暂不可用，请稍后再试" },
          { type: "done", content: "", done: true },
        ])
      )
    );

    await useInterviewStore.getState().askQuestion(1, "我的回答");

    const state = useInterviewStore.getState();
    expect(state.error).toBe("AI 服务暂不可用，请稍后再试");
    expect(state.streamingContent).toBe("");
    expect(state.isStreaming).toBe(false);
    expect(state.currentSession!.messages.map((m) => m.role)).toEqual(["ai", "user"]);
  });

  it("askQuestion HTTP 失败：记错误，仅保留本地追加的用户消息", async () => {
    useInterviewStore.setState({ currentSession: makeSession() });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));

    await useInterviewStore.getState().askQuestion(1, "我的回答");

    const state = useInterviewStore.getState();
    expect(state.error).toBe("HTTP 500");
    expect(state.isStreaming).toBe(false);
    expect(state.currentSession!.messages.map((m) => m.role)).toEqual(["ai", "user"]);
  });
});
