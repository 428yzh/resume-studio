import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { useHighlights } from "@web/hooks/useHighlights";
import { applyHighlights, compressWhitespace } from "@core/services/highlights";
import type { Highlight } from "@core/services/highlights";

interface Props {
  contentKey: string;
  markdown: string;
  /** 选中文字后点「问一问」：带上选中文本与字符偏移，用于挂一条锚定便签 */
  onAsk?: (sel: { text: string; start?: number; end?: number }) => void;
  /** 本内容块里已挂的便签锚点（在正文里画出来，点击可跳到该便签） */
  noteAnchors?: { id: string; text: string; start?: number }[];
  /** 点正文里的便签锚点 → 打开对应便签 */
  onNoteClick?: (id: string) => void;
}

interface NoteState {
  hl: Highlight;
  x: number;
  y: number;
}

const MARK_CLASS =
  "bg-amber-light/70 rounded-sm px-0.5 py-px cursor-pointer hover:bg-amber/40 transition-colors";

/** 便签锚点：蓝色下划线，点击打开该便签的讲解页 */
const NOTE_MARK_CLASS =
  "border-b-2 border-blue/50 bg-blue-light/40 cursor-pointer hover:bg-blue-light/70 transition-colors";
const NOTE_PREFIX = "__note__";

/** 选区在压缩全文里的起止偏移（供便签锚定）。起点/终点落在文本节点上才算得准，
 *  算不出的那一端留 undefined（便签退回只按文本锚定）。 */
function selectionOffsets(container: HTMLElement, sel: Selection): { start?: number; end?: number } {
  if (sel.rangeCount === 0) return {};
  const range = sel.getRangeAt(0);
  const { items, full } = buildFullText(container);
  const idxOf = (node: Node) => items.findIndex((it) => it.node === node);
  const si = idxOf(range.startContainer);
  const ei = idxOf(range.endContainer);
  const start = si >= 0
    ? compressWhitespace(full.slice(0, items[si].start + range.startOffset)).text.length
    : undefined;
  const end = ei >= 0
    ? compressWhitespace(full.slice(0, items[ei].start + range.endOffset)).text.length
    : start !== undefined
      ? start + compressWhitespace(sel.toString()).text.length
      : undefined;
  return { start, end };
}

/* 块级边界检测：两个相邻 text node 之间是否隔着块级元素（段落/列表项等）。
 * 利用浏览器规则——Range.toString() 对块级边界返回 \n、行内边界返回空串，
 * 与用户划词时 sel.toString() 的换行规则一致，跨块高亮才能对上。 */
function blockGap(a: Text, b: Text): boolean {
  const r = document.createRange();
  r.setStart(a, a.data.length);
  r.setEnd(b, 0);
  return /\n/.test(r.toString());
}

interface TextItem {
  node: Text;
  start: number;
  text: string;
}

/** 全文拼接：块级边界插 \n（与 sel.toString() 规则一致），行内边界直接相接 */
function buildFullText(container: HTMLElement): { items: TextItem[]; full: string } {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const items: TextItem[] = [];
  let full = "";
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue;
    if (items.length && blockGap(items[items.length - 1].node, node as Text)) full += "\n";
    items.push({ node: node as Text, start: full.length, text: node.nodeValue });
    full += node.nodeValue;
  }
  return { items, full };
}

/** 链接一律新窗口打开，别把正在看的讲解顶掉（不引 rehype-external-links，5 行够用） */
function openLinksInNewTab(node: { tagName?: string; properties?: Record<string, unknown>; children?: unknown[] }): void {
  if (node.tagName === "a" && node.properties?.href) {
    node.properties.target = "_blank";
    node.properties.rel = ["noreferrer"];
  }
  node.children?.forEach((c) => openLinksInNewTab(c as typeof node));
}

// markdown → HTML 字符串（同步）。渲染用 dangerouslySetInnerHTML：
// React 把容器内容当"不透明"，不会逐节点 reconcile，注入的 <mark> 不再与 React 冲突。
const processor = unified()
  .use(remarkParse)
  .use(remarkCjkFriendly)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(() => (tree) => openLinksInNewTab(tree as Parameters<typeof openLinksInNewTab>[0]))
  .use(rehypeStringify);

/** markdown 主体。memo：html 不变则 React 跳过重渲染，保住注入的高亮 <mark> */
const MarkdownBody = memo(function MarkdownBody({ html }: { html: string }) {
  return <div className="markdown-prose" dangerouslySetInnerHTML={{ __html: html }} />;
});

/**
 * 刷子划词高亮：开刷子模式后拖动文字即高亮，再拖动已高亮文字即取消。
 * 点击高亮可写笔记/删除。react-markdown v10 不支持 text 组件覆盖，且其虚拟 DOM 与
 * 命令式 <mark> 注入冲突（重渲染 removeChild 崩溃），故改为 HTML 字符串 + DOM 注入。
 */
export default function HighlightableMarkdown({ contentKey, markdown, onAsk, noteAnchors, onNoteClick }: Props) {
  const { highlights, addHighlight, updateHighlight, removeHighlight, clearAll } = useHighlights(contentKey);
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const noteInputRef = useRef<HTMLTextAreaElement>(null);
  const [note, setNote] = useState<NoteState | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  /** 划词后的浮动工具条：问一问 / 标记 */
  const [toolbar, setToolbar] = useState<{ x: number; y: number; text: string; start?: number; end?: number } | null>(null);

  // markdown → HTML 字符串（同步转换）
  const html = useMemo(() => {
    try {
      return String(processor.processSync(markdown));
    } catch {
      return "";
    }
  }, [markdown]);

  // 渲染后把高亮文本包成 <mark>（先撤销旧的，避免重复包裹）。
  // html 变化时 React 整体替换 innerHTML（旧 mark 一并丢弃），本 effect 重新注入。
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.querySelectorAll("mark[data-hl-id], mark[data-note-id]").forEach((m) => {
      m.replaceWith(document.createTextNode(m.textContent || ""));
    });
    container.normalize();

    // 高亮 + 便签锚点合并成一次注入：便签 id 加前缀区分，渲染成不同样式
    const combined: Highlight[] = [
      ...highlights,
      ...(noteAnchors ?? [])
        .filter((a) => a.text && a.text.trim())
        .map((a) => ({ id: NOTE_PREFIX + a.id, text: a.text, note: "", createdAt: 0, start: a.start })),
    ];
    if (!combined.length) return;

    // 对全文做一次匹配，把高亮区间再按 node 切分回写——跨行/跨节点的高亮才能命中。
    const { items, full } = buildFullText(container);
    if (!items.length) return;

    const segments = applyHighlights(full, combined);

    // 高亮段按全文坐标分配到各 text node 的切片（跨 node 时每个 node 各自包 mark）
    const piecesByNode = new Map<Text, { from: number; to: number; id: string }[]>();
    let pos = 0;
    let itemIdx = 0;
    for (const seg of segments) {
      if (seg.type === "text") { pos += seg.text.length; continue; }
      const segStart = pos;
      const segEnd = pos + seg.text.length;
      while (itemIdx < items.length && items[itemIdx].start + items[itemIdx].text.length <= segStart) {
        itemIdx++;
      }
      let p = segStart;
      while (p < segEnd && itemIdx < items.length) {
        const it = items[itemIdx];
        const from = Math.max(p, it.start);
        const to = Math.min(segEnd, it.start + it.text.length);
        if (to > from) {
          const list = piecesByNode.get(it.node) || [];
          list.push({ from: from - it.start, to: to - it.start, id: seg.id });
          piecesByNode.set(it.node, list);
        }
        p = to;
        if (to >= it.start + it.text.length) itemIdx++;
      }
      pos = segEnd;
    }

    for (const [textNode, pieces] of piecesByNode) {
      const text = textNode.nodeValue || "";
      const frag = document.createDocumentFragment();
      let cur = 0;
      for (const piece of pieces) {
        if (piece.from > cur) frag.appendChild(document.createTextNode(text.slice(cur, piece.from)));
        const mark = document.createElement("mark");
        if (piece.id.startsWith(NOTE_PREFIX)) {
          mark.dataset.noteId = piece.id.slice(NOTE_PREFIX.length);
          mark.className = NOTE_MARK_CLASS;
        } else {
          mark.dataset.hlId = piece.id;
          mark.className = MARK_CLASS;
        }
        mark.textContent = text.slice(piece.from, piece.to);
        if (mark.dataset.noteId) {
          mark.tabIndex = 0;
          mark.setAttribute("role", "button");
          mark.setAttribute("aria-label", `打开便签：${mark.textContent.slice(0, 20)}`);
        }
        frag.appendChild(mark);
        cur = piece.to;
      }
      if (cur < text.length) frag.appendChild(document.createTextNode(text.slice(cur)));
      textNode.parentNode?.replaceChild(frag, textNode);
    }
  }, [html, highlights, noteAnchors]);

  // 划词后弹工具条（问一问 / 标记）。
  // 不只在容器 mouseup 上判断：松手落在容器外、双击选词、Shift+方向键选词、
  // 触屏选择都不会经过 container 的 mouseup —— 监听全局 selectionchange 才灵敏。
  useEffect(() => {
    if (!onAsk) return;
    const container = containerRef.current;
    if (!container) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const evaluate = () => {
      timer = null;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) { setToolbar(null); return; }
      const text = sel.toString().trim();
      if (!text) { setToolbar(null); return; }
      const inside = (n: Node | null) => !!n && container.contains(n);
      const anchorEl = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
      if (anchorEl?.closest("[popover]")) return; // 选择发生在工具条 / 弹层里，不动
      if (!(inside(sel.anchorNode) || inside(sel.focusNode))) { setToolbar(null); return; }
      if (!sel.rangeCount) return;
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      const next = { x: rect.left + rect.width / 2, y: rect.top - 8, text, ...selectionOffsets(container, sel) };
      setToolbar((prev) =>
        prev && prev.text === next.text && Math.abs(prev.x - next.x) < 1 && Math.abs(prev.y - next.y) < 1 ? prev : next,
      );
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      // 留出 click 先执行：点工具条按钮时选区的 selectionchange 不能抢在 onClick 前把工具条关掉
      timer = setTimeout(evaluate, 120);
    };
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("pointerup", schedule, true);
    return () => {
      document.removeEventListener("selectionchange", schedule);
      document.removeEventListener("pointerup", schedule, true);
      if (timer) clearTimeout(timer);
    };
  }, [onAsk]);

  // 工具条用原生 popover：点外部 / Esc 由浏览器关闭，这里只跟随滚动收起
  useEffect(() => {
    if (!toolbar) return;
    const close = () => setToolbar(null);
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [toolbar]);

  useEffect(() => {
    const el = toolbarRef.current;
    if (!el) return;
    if (!toolbar) {
      if (el.matches(":popover-open")) el.hidePopover();
      return;
    }
    if (!el.matches(":popover-open")) {
      try { el.showPopover(); } catch { return; }
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(toolbar.x - w / 2, window.innerWidth - w - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(toolbar.y - h, window.innerHeight - h - 8))}px`;
  }, [toolbar]);

  useEffect(() => {
    const el = toolbarRef.current;
    if (!el) return;
    const onToggle = (e: Event) => {
      if ((e as Event & { newState?: string }).newState === "closed") setToolbar(null);
    };
    el.addEventListener("toggle", onToggle);
    return () => el.removeEventListener("toggle", onToggle);
  }, []);

  // 容器委托：点击 <mark> 打开笔记弹层
  const handleContainerClick = useCallback(
    (e: React.MouseEvent) => {
      const noteEl = (e.target as HTMLElement).closest("mark[data-note-id]") as HTMLElement | null;
      if (noteEl && onNoteClick) {
        onNoteClick(noteEl.dataset.noteId!);
        return;
      }
      const el = (e.target as HTMLElement).closest("mark[data-hl-id]") as HTMLElement | null;
      if (!el) return;
      const hl = highlights.find((h) => h.id === el.dataset.hlId);
      if (!hl) return;
      const rect = el.getBoundingClientRect();
      setNoteDraft(hl.note);
      setNote({ hl, x: rect.left, y: rect.bottom });
    },
    [highlights, onNoteClick]
  );

  // 便签锚点也是按钮：键盘 Enter / Space 打开
  const handleContainerKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const el = (e.target as HTMLElement).closest("mark[data-note-id]") as HTMLElement | null;
      if (!el || !onNoteClick) return;
      e.preventDefault();
      onNoteClick(el.dataset.noteId!);
    },
    [onNoteClick],
  );

  // 笔记弹层同样是 popover：显示后定位、聚焦输入框；点外部 / Esc 关闭
  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    if (!note) {
      if (el.matches(":popover-open")) el.hidePopover();
      return;
    }
    if (!el.matches(":popover-open")) {
      try { el.showPopover(); } catch { return; }
    }
    const pad = 8;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    el.style.left = `${Math.max(pad, Math.min(note.x, window.innerWidth - w - pad))}px`;
    el.style.top = `${Math.max(pad, Math.min(note.y + 6, window.innerHeight - h - pad))}px`;
    noteInputRef.current?.focus();
  }, [note]);

  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    const onToggle = (e: Event) => {
      if ((e as Event & { newState?: string }).newState === "closed") setNote(null);
    };
    el.addEventListener("toggle", onToggle);
    return () => el.removeEventListener("toggle", onToggle);
  }, []);

  return (
    <div
      ref={containerRef}
      onClick={handleContainerClick}
      onKeyDown={handleContainerKeyDown}
      data-hl-container="true"
      className="relative"
    >
      {/* markdown 主体用 memo 包裹：html 没变时 React 完全跳过它（父级重渲染/弹层
          都不会重置 innerHTML，注入的高亮 <mark> 才能存活）。html 真的变化时才重渲染，
          由下方 effect 重新注入高亮 */}
      <MarkdownBody html={html} />

      {/* 划词工具条：原生 popover（点外部 / Esc 关闭） */}
      <div
        ref={toolbarRef}
        popover="auto"
        role="toolbar"
        aria-label="选中文字操作"
        className="fixed inset-auto z-[70] m-0 rounded-full bg-ink px-1.5 py-1 text-white shadow-lg"
        style={{ left: 0, top: 0 }}
      >
        {toolbar && (
          <span className="flex items-center gap-1">
            <button
              onClick={() => {
                onAsk?.({ text: toolbar.text, start: toolbar.start, end: toolbar.end });
                setToolbar(null);
                window.getSelection()?.removeAllRanges();
              }}
              className="rounded-full px-3 py-1 text-[12.5px] font-medium hover:bg-white/15 transition-colors"
            >
              问一问
            </button>
            <span className="h-4 w-px bg-white/20" />
            <button
              onClick={() => {
                addHighlight(toolbar.text, toolbar.start);
                setToolbar(null);
                window.getSelection()?.removeAllRanges();
              }}
              className="rounded-full px-3 py-1 text-[12.5px] font-medium hover:bg-white/15 transition-colors"
            >
              标记
            </button>
          </span>
        )}
      </div>

      {/* 笔记弹层：原生 popover（点外部 / Esc 关闭） */}
      <div
        ref={popoverRef}
        popover="auto"
        role="dialog"
        aria-label="高亮笔记"
        className="fixed inset-auto z-[60] m-0 w-64 rounded-xl border border-hairline bg-canvas p-3 shadow-lg"
        style={{ left: 0, top: 0 }}
      >
        {note && (
          <>
            <p className="text-xs text-slate mb-1.5 line-clamp-2">{note.hl.text}</p>
            <textarea
              ref={noteInputRef}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              aria-label="笔记内容"
              placeholder="写下你的笔记，下次复习时能想起来…"
              rows={3}
              className="w-full border border-hairline rounded-lg px-2.5 py-1.5 text-xs bg-canvas outline-none focus:border-blue resize-none placeholder:text-muted/50"
            />
            <div className="flex items-center justify-between mt-2">
              <button
                onClick={() => {
                  removeHighlight(note.hl.id);
                  setNote(null);
                }}
                className="text-xs text-red/70 hover:text-red transition-colors"
              >
                删除高亮
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setNote(null)}
                  className="text-xs text-slate hover:text-ink px-2 py-1 rounded-full transition-colors"
                >
                  取消
                </button>
                <button
                  onClick={() => {
                    updateHighlight(note.hl.id, noteDraft.trim());
                    setNote(null);
                  }}
                  className="text-xs font-medium bg-blue text-white rounded-full px-3 py-1 hover:bg-blue/90 transition-colors"
                >
                  保存
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* 全部清除（有高亮时） */}
      {highlights.length > 0 && (
        <button
          onClick={clearAll}
          className="mt-2 text-[11px] text-muted hover:text-red transition-colors"
          title="清除本内容的所有高亮"
        >
          清除 {highlights.length} 处高亮
        </button>
      )}
    </div>
  );
}
