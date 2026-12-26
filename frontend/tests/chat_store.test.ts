/**
 * TC-STORE-CHAT：学习答疑（每单元一个会话；2026-11-13 起纯问答、不自动开场）
 *
 * open 只置 opened（不发请求）；ask 续聊；retry 替换失败的那一轮。
 * SSE 事件形状 {content, done}，失败在收尾事件或 HTTP 状态上体现。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { chatRoomKey, useChatStore } from "../core/stores/chatStore";

/** 构造带 SSE 流的 Response（同 feynman_store.test.ts 的写法） */
function sseResponse(chunks: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

const evt = (o: object) => `data: ${JSON.stringify(o)}\n\n`;
const DONE = evt({ content: "", done: true });

function roomOf(skillId: number, unitKey: string) {
  return useChatStore.getState().rooms[chatRoomKey(skillId, unitKey)];
}

describe("TC-STORE-CHAT 学习答疑 store", () => {
  beforeEach(() => {
    useChatStore.setState({ rooms: {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("TC-STORE-CHAT-001: open 只置 opened，不发请求（不自动开场）", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await useChatStore.getState().open(1, "4");

    expect(fetchMock).not.toHaveBeenCalled();
    const room = roomOf(1, "4")!;
    expect(room.opened).toBe(true);
    expect(room.messages).toEqual([]);
  });

  it("TC-STORE-CHAT-002: 开过的会话再点开也不发请求", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await useChatStore.getState().open(1, "4");
    await useChatStore.getState().open(1, "4");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("TC-STORE-CHAT-003: 会话按单元隔离", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(sseResponse([evt({ content: "四号的", done: false }), DONE]))
      .mockResolvedValueOnce(sseResponse([evt({ content: "五号的", done: false }), DONE]));
    vi.stubGlobal("fetch", fetchMock);

    await useChatStore.getState().open(1, "4");
    await useChatStore.getState().open(1, "5");
    await useChatStore.getState().ask(1, "4", "问四");
    await useChatStore.getState().ask(1, "5", "问五");

    expect(roomOf(1, "4")!.messages.map((m) => m.content)).toEqual(["问四", "四号的"]);
    expect(roomOf(1, "5")!.messages.map((m) => m.content)).toEqual(["问五", "五号的"]);
  });

  it("TC-STORE-CHAT-004: 提问失败 → error 用 FastAPI detail、空气泡撤掉；重试后成功", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "AI 服务未配置" }), { status: 400 }))
      .mockResolvedValueOnce(sseResponse([evt({ content: "这是答案", done: false }), DONE]));
    vi.stubGlobal("fetch", fetchMock);

    await useChatStore.getState().open(1, "4");
    await useChatStore.getState().ask(1, "4", "什么是消息循环");
    let room = roomOf(1, "4")!;
    expect(room.error).toBe("AI 服务未配置");
    expect(room.messages.map((m) => m.content)).toEqual(["什么是消息循环"]); // 空气泡被撤掉

    await useChatStore.getState().retry(1, "4");
    room = roomOf(1, "4")!;
    expect(room.error).toBeNull();
    expect(room.messages.map((m) => m.content)).toEqual(["什么是消息循环", "这是答案"]);
  });

  it("TC-STORE-CHAT-005: 中途断流保留半截文字；重试替换半截而不是重复追加", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(sseResponse([
        evt({ content: "半截", done: false }),
        evt({ content: "", done: true, error: "AI 回复失败: boom" }),
      ]))
      .mockResolvedValueOnce(sseResponse([evt({ content: "完整回复", done: false }), DONE]));
    vi.stubGlobal("fetch", fetchMock);

    await useChatStore.getState().open(1, "4");
    await useChatStore.getState().ask(1, "4", "问题A");
    let room = roomOf(1, "4")!;
    expect(room.messages.map((m) => m.content)).toEqual(["问题A", "半截"]);
    expect(room.error).toContain("boom");

    await useChatStore.getState().retry(1, "4");
    room = roomOf(1, "4")!;
    // 重发的历史里没有那半截
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).messages).toEqual([
      { role: "user", content: "问题A" },
    ]);
    expect(room.messages.map((m) => m.content)).toEqual(["问题A", "完整回复"]);
    expect(room.error).toBeNull();
  });

  it("TC-STORE-CHAT-006: ask 把完整历史交给服务端（服务端无状态）", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(sseResponse([evt({ content: "嗯", done: false }), DONE]))
      .mockResolvedValueOnce(sseResponse([evt({ content: "再答", done: false }), DONE]));
    vi.stubGlobal("fetch", fetchMock);

    await useChatStore.getState().open(1, "4");
    await useChatStore.getState().ask(1, "4", "问题A");
    await useChatStore.getState().ask(1, "4", "问题B");

    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      unit_key: "4",
      messages: [
        { role: "user", content: "问题A" },
        { role: "ai", content: "嗯" },
        { role: "user", content: "问题B" },
      ],
    });
  });
});
