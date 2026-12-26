import { create } from "zustand";
import { notifyIfUnauthorized } from "@core/api/client";
import { useAuthStore } from "@core/stores/authStore";

/**
 * 标注式提问：便签锚定在「某块内容里选中的一段文字」上（或顶部的自由提问）。
 * - 一条便签 = 一条问答线程，带 contentKey（哪块内容）+ 起止偏移（锚到这段文字）
 * - 可有父便签（便签页里再划词再问 = 子便签），扁平成数组用 parentId 组树
 * - 落服务端：整棵单元便签树一起存取（`/api/skills/:id/annotations`）
 */

export interface NoteMessage {
  role: "user" | "ai";
  content: string;
}

export interface NoteAnchor {
  /** 选中文字所在的 contentKey（同 highlights 的内容块标识） */
  contentKey: string;
  text: string;
  start?: number;
  end?: number;
}

export interface Annotation {
  id: string;
  /** null = 顶层（挂在某块内容上，或自由提问）；非 null = 某条便签的子便签 */
  parentId: string | null;
  /** null = 自由提问（置顶、不锚定文字） */
  anchor: NoteAnchor | null;
  /** 书签/便签标题：选中词，或 AI 收敛出的主题 */
  title: string;
  /** 收藏：跨技能汇总在 /favorites，点击可直达该主题问一问 */
  favorite?: boolean;
  messages: NoteMessage[];
  streaming: boolean;
  error: string | null;
  createdAt: number;
}

const unitKeyOf = (skillId: number, unitKey: string) => `${skillId}__${unitKey}`;

function newId(): string {
  try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}

/** 沿 parentId 收集 id 及其全部子孙（删除便签时整棵子树一起删） */
export function descendantIds(list: Annotation[], id: string): Set<string> {
  const doomed = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const a of list) {
      if (a.parentId && doomed.has(a.parentId) && !doomed.has(a.id)) {
        doomed.add(a.id);
        changed = true;
      }
    }
  }
  return doomed;
}

/** 落盘时去掉瞬态字段（streaming / error），服务端只存稳定内容 */
function serialize(list: Annotation[]) {
  return list.map((a) => ({
    id: a.id, parentId: a.parentId, anchor: a.anchor, title: a.title, favorite: !!a.favorite,
    messages: a.messages, createdAt: a.createdAt,
  }));
}

/** 一次性迁移：读旧 localStorage（`annotations__u{id}`）里这个单元的数据，服务端还没有时认领上来 */
function readLegacy(uk: string): Annotation[] {
  const id = useAuthStore.getState().user?.id;
  if (!id) return [];
  try {
    const raw = localStorage.getItem(`annotations__u${id}`);
    if (!raw) return [];
    const all = JSON.parse(raw) as Record<string, Partial<Annotation>[]>;
    return (all[uk] ?? [])
      .filter((a) => a && typeof a.id === "string" && Array.isArray(a.messages))
      .map((a) => ({
        id: a.id!, parentId: a.parentId ?? null, anchor: a.anchor ?? null, title: a.title ?? "",
        favorite: !!a.favorite, messages: a.messages as NoteMessage[], streaming: false, error: null, createdAt: a.createdAt ?? 0,
      }));
  } catch {
    return [];
  }
}

interface AnnotationState {
  /** unitKey(`${skillId}__${unitKey}`) → 该单元所有便签（扁平，用 parentId 组树） */
  notes: Record<string, Annotation[]>;
  /** 首次进某单元时从服务端拉一次；重复调用无副作用 */
  hydrate: (skillId: number, unitKey: string) => Promise<void>;
  /** 先挂一条空便签（选中文字后立刻出现卡片，等用户在第一张卡里写问题）；返回便签 id */
  addDraft: (
    skillId: number, unitKey: string,
    init: { title: string; anchor: NoteAnchor | null; parentId?: string | null },
  ) => string;
  /** 新建便签并流式作答；返回便签 id */
  create: (
    skillId: number, unitKey: string,
    init: { title: string; question: string; anchor: NoteAnchor | null; parentId?: string | null },
  ) => Promise<string>;
  ask: (skillId: number, unitKey: string, noteId: string, text: string) => Promise<void>;
  retry: (skillId: number, unitKey: string, noteId: string) => Promise<void>;
  rename: (skillId: number, unitKey: string, noteId: string, title: string) => void;
  toggleFavorite: (skillId: number, unitKey: string, noteId: string) => void;
  remove: (skillId: number, unitKey: string, noteId: string) => void;
}

export const useAnnotationStore = create<AnnotationState>((set, get) => {
  /** 已从服务端加载过的单元（避免重复 GET）；换用户时清空 */
  const loaded = new Set<string>();
  let lastUserId: number | null = null;
  const saveTimers: Record<string, ReturnType<typeof setTimeout>> = {};

  const persist = (skillId: number, unitKey: string) => {
    const uk = unitKeyOf(skillId, unitKey);
    if (saveTimers[uk]) clearTimeout(saveTimers[uk]);
    // 防抖：流式结束后可能连续 patch 几次，合并成一次整树覆盖写
    saveTimers[uk] = setTimeout(async () => {
      const items = serialize(get().notes[uk] ?? []);
      try {
        const resp = await fetch(`/api/skills/${skillId}/annotations`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ unit_key: unitKey, items }),
        });
        notifyIfUnauthorized(resp);
      } catch { /* 落盘失败不打断；下次改动再存 */ }
    }, 400);
  };

  const hydrate = async (skillId: number, unitKey: string) => {
    const user = useAuthStore.getState().user;
    if (!user) return;
    if (user.id !== lastUserId) {
      lastUserId = user.id;
      loaded.clear();
      set({ notes: {} });
    }
    const uk = unitKeyOf(skillId, unitKey);
    if (loaded.has(uk)) return;
    loaded.add(uk);
    try {
      const resp = await fetch(`/api/skills/${skillId}/annotations?unit_key=${encodeURIComponent(unitKey)}`);
      notifyIfUnauthorized(resp);
      if (!resp.ok) return;
      const data = (await resp.json()) as { items?: Partial<Annotation>[] };
      const server: Annotation[] = (data.items ?? [])
        .filter((a) => a && typeof a.id === "string")
        .map((a) => ({
          id: a.id!,
          parentId: a.parentId ?? null,
          anchor: a.anchor ?? null,
          title: a.title ?? "",
          favorite: !!a.favorite,
          messages: Array.isArray(a.messages) ? (a.messages as NoteMessage[]) : [],
          streaming: false, error: null, createdAt: a.createdAt ?? 0,
        }));
      // 服务端还没有、但浏览器里留着旧便签 → 认领上来并落一次服务端
      const base = server.length ? server : readLegacy(uk);
      // 服务端数据 + 拉取间隙本地新建的便签（同时存在时本地优先，避免把刚挂的卡片吞掉）
      const cur = get().notes[uk] ?? [];
      const byId = new Map(base.map((a) => [a.id, a]));
      for (const a of cur) byId.set(a.id, a);
      const merged = [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
      set((s) => ({ notes: { ...s.notes, [uk]: merged } }));
      if (!server.length && base.length) persist(skillId, unitKey);
    } catch {
      loaded.delete(uk); // 失败允许下次重试
    }
  };

  const patch = (uk: string, id: string, p: Partial<Annotation>) => {
    set((s) => ({ notes: { ...s.notes, [uk]: (s.notes[uk] ?? []).map((a) => (a.id === id ? { ...a, ...p } : a)) } }));
  };

  /** 首次提问后把问题收敛成短主题（服务端已有接口；失败保留原标题，不打断作答） */
  const titleRequested = new Set<string>();
  const refreshTitle = async (
    skillId: number, unitKey: string, noteId: string, question: string, focusText = "",
  ) => {
    const uk = unitKeyOf(skillId, unitKey);
    if (titleRequested.has(noteId)) return;
    titleRequested.add(noteId);
    try {
      const resp = await fetch(`/api/skills/${skillId}/notes/topic`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, focus_text: focusText }),
      });
      notifyIfUnauthorized(resp);
      if (!resp.ok) { titleRequested.delete(noteId); return; }
      const data = (await resp.json()) as { topic?: string };
      const topic = String(data.topic || "").trim();
      if (topic) {
        patch(uk, noteId, { title: topic });
        persist(skillId, unitKey);
      }
    } catch {
      titleRequested.delete(noteId); // 允许下次提问再试
    }
  };

  /** 沿 parentId 往上收集父便签的问答，拼成 ancestors（"问：… / 答：…"） */
  const ancestorsOf = (list: Annotation[], parentId: string | null): string[] => {
    const out: string[] = [];
    let cur = parentId;
    const byId = new Map(list.map((a) => [a.id, a]));
    while (cur) {
      const p = byId.get(cur);
      if (!p) break;
      const q = p.messages.find((m) => m.role === "user")?.content ?? "";
      const ans = p.messages.find((m) => m.role === "ai")?.content ?? "";
      if (q) out.unshift(`问：${q}${ans ? ` / 答：${ans}` : ""}`);
      cur = p.parentId;
    }
    return out.slice(-3); // 只带最近三层，避免越聊越长
  };

  const runTurn = async (
    skillId: number, unitKey: string, noteId: string,
    history: NoteMessage[], focusText: string, ancestors: string[],
  ) => {
    const uk = unitKeyOf(skillId, unitKey);
    patch(uk, noteId, { streaming: true, error: null, messages: [...history, { role: "ai", content: "" }] });
    let aiContent = "";
    const settle = (err: string | null) => {
      patch(uk, noteId, {
        streaming: false, error: err,
        messages: aiContent ? [...history, { role: "ai", content: aiContent }] : history,
      });
      persist(skillId, unitKey);
    };
    try {
      const resp = await fetch(`/api/skills/${skillId}/notes/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unit_key: unitKey, messages: history, focus_text: focusText, ancestors }),
      });
      notifyIfUnauthorized(resp);
      if (!resp.ok) {
        let msg = `请求失败（${resp.status}）`;
        try { msg = (await resp.json()).detail || msg; } catch { /* 非 JSON */ }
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
          try { parsed = JSON.parse(line.slice(6)); } catch { continue; }
          if (parsed.content) {
            aiContent += parsed.content;
            patch(uk, noteId, { messages: [...history, { role: "ai", content: aiContent }] });
          }
          if (parsed.done && parsed.error) streamError = parsed.error;
        }
      }
      settle(streamError);
    } catch (e) {
      settle(e instanceof Error ? e.message : "网络异常");
    }
  };

  return {
    notes: {},
    hydrate,

    addDraft: (skillId, unitKey, init) => {
      const uk = unitKeyOf(skillId, unitKey);
      const id = newId();
      const note: Annotation = {
        id, parentId: init.parentId ?? null, anchor: init.anchor, title: init.title,
        messages: [], streaming: false, error: null, createdAt: Date.now(),
      };
      set((s) => ({ notes: { ...s.notes, [uk]: [...(s.notes[uk] ?? []), note] } }));
      persist(skillId, unitKey);
      return id;
    },

    create: async (skillId, unitKey, init) => {
      const uk = unitKeyOf(skillId, unitKey);
      const id = newId();
      const note: Annotation = {
        id, parentId: init.parentId ?? null, anchor: init.anchor, title: init.title,
        messages: [], streaming: false, error: null, createdAt: Date.now(),
      };
      const list = get().notes[uk] ?? [];
      set((s) => ({ notes: { ...s.notes, [uk]: [...(s.notes[uk] ?? []), note] } }));
      void refreshTitle(skillId, unitKey, id, init.question, init.anchor?.text ?? "");
      await runTurn(skillId, unitKey, id, [{ role: "user", content: init.question }],
        init.anchor?.text ?? "", ancestorsOf(list, note.parentId));
      return id;
    },

    ask: async (skillId, unitKey, noteId, text) => {
      const uk = unitKeyOf(skillId, unitKey);
      const list = get().notes[uk] ?? [];
      const note = list.find((a) => a.id === noteId);
      if (!note || note.streaming) return;
      if (note.messages.length === 0) void refreshTitle(skillId, unitKey, noteId, text, note.anchor?.text ?? "");
      await runTurn(skillId, unitKey, noteId, [...note.messages, { role: "user", content: text }],
        note.anchor?.text ?? "", ancestorsOf(list, note.parentId));
    },

    retry: async (skillId, unitKey, noteId) => {
      const uk = unitKeyOf(skillId, unitKey);
      const list = get().notes[uk] ?? [];
      const note = list.find((a) => a.id === noteId);
      if (!note || note.streaming || !note.error) return;
      const last = note.messages[note.messages.length - 1];
      const history = last?.role === "ai" ? note.messages.slice(0, -1) : note.messages;
      await runTurn(skillId, unitKey, noteId, history, note.anchor?.text ?? "", ancestorsOf(list, note.parentId));
    },

    rename: (skillId, unitKey, noteId, title) => {
      const next = title.trim();
      if (!next) return;
      const uk = unitKeyOf(skillId, unitKey);
      patch(uk, noteId, { title: next });
      persist(skillId, unitKey);
    },

    toggleFavorite: (skillId, unitKey, noteId) => {
      const uk = unitKeyOf(skillId, unitKey);
      const note = (get().notes[uk] ?? []).find((a) => a.id === noteId);
      if (!note) return;
      patch(uk, noteId, { favorite: !note.favorite });
      persist(skillId, unitKey);
    },

    remove: (skillId, unitKey, noteId) => {
      const uk = unitKeyOf(skillId, unitKey);
      set((s) => {
        const list = s.notes[uk] ?? [];
        const doomed = descendantIds(list, noteId);
        return { notes: { ...s.notes, [uk]: list.filter((a) => !doomed.has(a.id)) } };
      });
      persist(skillId, unitKey);
    },
  };
});
