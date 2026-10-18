import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../core/api/client", () => {
  class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }
  return {
    ApiError,
    notifyIfUnauthorized: vi.fn(),
    api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  };
});

async function loadStores(userId: number) {
  const { useAuthStore } = await import("../core/stores/authStore");
  useAuthStore.setState({
    user: { id: userId, email: "a@b.com", email_verified: true },
    loading: false,
    initialized: true,
  });
  const { useChatStore } = await import("../core/stores/chatStore");
  return useChatStore;
}

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
  vi.restoreAllMocks();
});

afterEach(() => vi.restoreAllMocks());

describe("TC-CHAT-PERSIST: 问一问本地持久化", () => {
  it("按用户读回房间：open 不重跑开场，也不再请求 AI", async () => {
    localStorage.setItem("chat_rooms__u7", JSON.stringify({
      "3__1,2": { messages: [{ role: "ai", content: "先读了一遍笔记" }], opened: true },
    }));
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const useChatStore = await loadStores(7);
    await useChatStore.getState().open(3, "1,2");

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(useChatStore.getState().rooms["3__1,2"]?.messages[0]?.content).toBe("先读了一遍笔记");
  });

  it("别的用户的房间不串进来", async () => {
    localStorage.setItem("chat_rooms__u8", JSON.stringify({
      "3__1,2": { messages: [{ role: "ai", content: "别人的对话" }], opened: true },
    }));
    // 让可能发生的开场请求立刻失败，避免真网络
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));

    const useChatStore = await loadStores(7);
    await useChatStore.getState().open(3, "1,2");

    expect(useChatStore.getState().rooms["3__1,2"]?.messages).toEqual([]);
  });
});
