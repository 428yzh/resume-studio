import { create } from "zustand";
import { notifyIfUnauthorized } from "@core/api/client";
import { useAuthStore } from "@core/stores/authStore";

/**
 * 问一问（结论 5）：每个学习单元一条对话。
 *
 * - 会话按用户存 localStorage（关掉再打开不再重跑开场）；流式/错误态不落盘
 * - 服务端无状态：每轮都现拼语境（技能备注 + 这块图谱 + 最新笔记原文，结论 10）
 * - 开场（messages: []）时服务端补一条「先读一遍笔记」的指令：AI 做简短点评 + 指不足，
 *   之后就是普通聊天。不判分、不落库（结论 27）
 */

export interface ChatMessage {
  role: "user" | "ai";
  content: string;
}

/** 单个单元的会话。key = `${skillId}__${unitKey}` —— 不同单元互不干扰（同 feynman 房隔离） */
export interface ChatRoom {
  messages: ChatMessage[];
  /** 开场成功过没有：点开不重载、不回放开场（结论 2/16） */
  opened: boolean;
  streaming: boolean;
  error: string | null;
}

const EMPTY_ROOM: ChatRoom = { messages: [], opened: false, streaming: false, error: null };

interface ChatState {
  rooms: Record<string, ChatRoom>;
  /** 打开会话：没开过就开场（让 AI 先读一遍笔记），开过则是 no-op */
  open: (skillId: number, unitKey: string) => Promise<void>;
  ask: (skillId: number, unitKey: string, text: string) => Promise<void>;
  /** 重发失败的那一轮：半截回复被替换，不是接在后面重复追加（结论 19） */
  retry: (skillId: number, unitKey: string) => Promise<void>;
}

export const chatRoomKey = (skillId: number, unitKey: string) => `${skillId}__${unitKey}`;

/* ── localStorage 持久化（按用户隔离；只存消息和 opened） ── */
const STORAGE_PREFIX = "chat_rooms__u";

function storageKey(): string | null {
  const id = useAuthStore.getState().user?.id;
  return id ? `${STORAGE_PREFIX}${id}` : null;
}

/** 读盘并合并（内存里的优先：同一次会话里已有的房间不被旧盘覆盖）。
 *  `ponytail:` 单个 localStorage 键，几百条消息的量级够用；再大就换服务端表。 */
function loadRooms(): Record<string, ChatRoom> {
  const key = storageKey();
  if (!key) return {};
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const saved = JSON.parse(raw) as Record<string, Partial<ChatRoom>>;
    const clean: Record<string, ChatRoom> = {};
    for (const [k, room] of Object.entries(saved)) {
      if (!room || !Array.isArray(room.messages) || room.messages.length === 0) continue;
      clean[k] = {
        messages: room.messages.filter((m) => m && typeof m.content === "string"),
        opened: !!room.opened,
        streaming: false,
        error: null,
      };
    }
    return clean;
  } catch {
    return {};
  }
}

export const useChatStore = create<ChatState>((set, get) => {
  let hydrated = false;

  /** 首次用到时读盘；StrictMode 双跑 / 多次 open 只读一次 */
  const hydrate = () => {
    if (hydrated) return;
    hydrated = true;
    const saved = loadRooms();
    if (Object.keys(saved).length) set((s) => ({ rooms: { ...saved, ...s.rooms } }));
  };

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const schedulePersist = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const key = storageKey();
      if (!key) return;
      try {
        const data: Record<string, { messages: ChatMessage[]; opened: boolean }> = {};
        for (const [k, room] of Object.entries(get().rooms)) {
          if (!room.messages.length) continue;
          data[k] = { messages: room.messages, opened: room.opened };
        }
        localStorage.setItem(key, JSON.stringify(data));
      } catch { /* 存不下就算了：最多下次重开再跑一遍开场 */ }
    }, 400);
  };

  /** 发一轮并流式收字。history 是这轮要发的完整历史（不含本轮的 AI 回复） */
  const runTurn = async (skillId: number, unitKey: string, history: ChatMessage[]) => {
    const key = chatRoomKey(skillId, unitKey);
    const patch = (p: Partial<ChatRoom>) => {
      set((s) => ({ rooms: { ...s.rooms, [key]: { ...(s.rooms[key] ?? EMPTY_ROOM), ...p } } }));
      schedulePersist();
    };

    // 先挂上空的 AI 气泡，流式逐字往里填
    patch({ streaming: true, error: null, messages: [...history, { role: "ai", content: "" }] });

    let aiContent = "";
    /** 收尾：有半截就留半截（结论 19），一个字没有就撤掉空气泡 */
    const settle = (err: string | null) =>
      patch({
        streaming: false,
        error: err,
        messages: aiContent ? [...history, { role: "ai", content: aiContent }] : history,
      });

    try {
      const resp = await fetch(`/api/skills/${skillId}/notes/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unit_key: unitKey, messages: history }),
      });
      notifyIfUnauthorized(resp);
      if (!resp.ok) {
        // FastAPI 错误体是 {"detail": "..."}，拿它当 error 文案
        let msg = `请求失败（${resp.status}）`;
        try {
          msg = (await resp.json()).detail || msg;
        } catch { /* 非 JSON 响应，用兜底文案 */ }
        throw new Error(msg);
      }

      const reader = resp.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamError: string | null = null;

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          let parsed: { content?: string; done?: boolean; error?: string };
          try {
            parsed = JSON.parse(line.slice(6));
          } catch {
            continue; // 半行/坏行跳过
          }
          if (parsed.content) {
            aiContent += parsed.content;
            patch({ messages: [...history, { role: "ai", content: aiContent }] });
          }
          if (parsed.done && parsed.error) streamError = parsed.error;
        }
      }
      // 开场成功才记 opened：失败的开场留着，下次点开/重试会再开一次
      if (!streamError) patch({ opened: true });
      settle(streamError);
    } catch (e) {
      settle(e instanceof Error ? e.message : "网络异常");
    }
  };

  return {
    rooms: {},

    open: async (skillId, unitKey) => {
      hydrate();
      const key = chatRoomKey(skillId, unitKey);
      const room = get().rooms[key];
      if (room?.opened || room?.streaming) return; // 每单元单例：开过就不再动
      // 2026-11-13 起不自动开场（原来是让 AI 读一遍笔记做点评）：纯问答，
      // 打开就是空白对话 + 建议问题，省一次调用也让用户立刻能问。
      set((s) => ({
        rooms: { ...s.rooms, [key]: { ...(s.rooms[key] ?? EMPTY_ROOM), opened: true } },
      }));
    },

    ask: async (skillId, unitKey, text) => {
      hydrate();
      const room = get().rooms[chatRoomKey(skillId, unitKey)];
      if (!room?.opened || room.streaming) return;
      await runTurn(skillId, unitKey, [...room.messages, { role: "user", content: text }]);
    },

    retry: async (skillId, unitKey) => {
      hydrate();
      const room = get().rooms[chatRoomKey(skillId, unitKey)];
      if (!room || room.streaming || !room.error) return;
      // 去掉结尾那半截 AI 回复再重发 —— 重试是替换它，不是接在它后面
      const last = room.messages[room.messages.length - 1];
      const history = last?.role === "ai" ? room.messages.slice(0, -1) : room.messages;
      await runTurn(skillId, unitKey, history);
    },
  };
});
