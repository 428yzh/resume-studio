import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useAnnotationStore } from "../core/stores/annotationStore";

/** 构造带 SSE 流的 Response（同 chat_store.test.ts） */
function sseResponse(chunks: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

const DONE = `data: ${JSON.stringify({ content: "", done: true })}\n\n`;

describe("TC-ANN 便签主题上下文", () => {
  beforeEach(() => {
    useAnnotationStore.setState({ notes: {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("TC-ANN-002: 划词提问的主题请求同时带用户问题和选中原文", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/notes/topic")) {
        return new Response(JSON.stringify({ topic: "消息循环机制" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/notes/chat")) return sseResponse([DONE]);
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await useAnnotationStore.getState().create(1, "4", {
      title: "消息循环",
      question: "它是怎么转起来的？",
      anchor: { contentKey: "k", text: "消息循环靠 while 轮询消息队列" },
    });

    const topicCall = fetchMock.mock.calls.find(([input]) => String(input).includes("/notes/topic"));
    expect(topicCall).toBeTruthy();
    const body = JSON.parse((topicCall![1] as RequestInit).body as string);
    expect(body).toEqual({
      question: "它是怎么转起来的？",
      focus_text: "消息循环靠 while 轮询消息队列",
    });

    // 等 400ms 防抖落盘，避免测试结束后定时器拿真实 fetch 发请求
    await new Promise((r) => setTimeout(r, 450));
  });

  it("TC-ANN-003: 手动修改便签主题会更新状态并落盘，空标题不覆盖", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    useAnnotationStore.setState({
      notes: {
        "1__4": [{
          id: "n1", parentId: null, anchor: null, title: "消息循环", messages: [],
          streaming: false, error: null, createdAt: 1,
        }],
      },
    });

    useAnnotationStore.getState().rename(1, "4", "n1", "   ");
    expect(useAnnotationStore.getState().notes["1__4"][0].title).toBe("消息循环");

    useAnnotationStore.getState().rename(1, "4", "n1", "  事件循环  ");
    expect(useAnnotationStore.getState().notes["1__4"][0].title).toBe("事件循环");
    await new Promise((r) => setTimeout(r, 450));

    const put = fetchMock.mock.calls.find(
      ([input, init]) => String(input).includes("/api/skills/1/annotations") && (init as RequestInit | undefined)?.method === "PUT",
    );
    expect(put).toBeTruthy();
    const body = JSON.parse((put as unknown as [RequestInfo, RequestInit])[1].body as string);
    expect(body.items[0].title).toBe("事件循环");
  });

  it("TC-ANN-004: 收藏 / 取消收藏便签会落盘 favorite 字段", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    useAnnotationStore.setState({
      notes: {
        "1__4": [{
          id: "n1", parentId: null, anchor: null, title: "消息循环", messages: [],
          streaming: false, error: null, createdAt: 1,
        }],
      },
    });

    useAnnotationStore.getState().toggleFavorite(1, "4", "n1");
    expect(useAnnotationStore.getState().notes["1__4"][0].favorite).toBe(true);
    await new Promise((r) => setTimeout(r, 450));

    const put = fetchMock.mock.calls.find(
      ([input, init]) => String(input).includes("/api/skills/1/annotations") && (init as RequestInit | undefined)?.method === "PUT",
    );
    expect(put).toBeTruthy();
    const body = JSON.parse((put as unknown as [RequestInfo, RequestInit])[1].body as string);
    expect(body.items[0].favorite).toBe(true);

    useAnnotationStore.getState().toggleFavorite(1, "4", "n1");
    expect(useAnnotationStore.getState().notes["1__4"][0].favorite).toBe(false);
    await new Promise((r) => setTimeout(r, 450));
  });
});
