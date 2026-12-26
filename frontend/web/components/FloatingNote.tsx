import { useState, useCallback, useRef, useEffect } from "react";
import MarkdownContent from "./MarkdownContent";

interface FloatingNoteProps {
  /** 便签正文（来自服务端 `skill_notes.sticky`） */
  initialText: string;
  /** 防抖后回写服务端；父组件同时更新自己的 sticky 状态 */
  onSave: (text: string) => void;
  /** 位置仍存本地：这是纯 UI 状态，不属于用户内容 */
  posKey: string;
  /** Close handler */
  onClose: () => void;
}

type MdAction = "bold" | "heading" | "bullet" | "ordered";

/** 在原文上执行工具栏动作，返回新文本与新光标位置（纯函数，可单测） */
export function applyMdAction(
  text: string,
  start: number,
  end: number,
  action: MdAction,
): { next: string; start: number; end: number } {
  if (action === "bold") {
    if (start === end) {
      const next = `${text.slice(0, start)}****${text.slice(start)}`;
      return { next, start: start + 2, end: start + 2 };
    }
    const next = `${text.slice(0, start)}**${text.slice(start, end)}**${text.slice(end)}`;
    return { next, start: start + 2, end: end + 2 };
  }
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const lineEndIdx = text.indexOf("\n", start);
  const line = text.slice(lineStart, lineEndIdx === -1 ? text.length : lineEndIdx);
  const exists =
    action === "heading"
      ? /^#{1,6}\s/.test(line)
      : action === "bullet"
        ? /^[-*+]\s/.test(line)
        : /^\d+[.)]\s/.test(line);
  if (exists) return { next: text, start, end };
  const prefix = action === "heading" ? "# " : action === "bullet" ? "- " : "1. ";
  const next = text.slice(0, lineStart) + prefix + text.slice(lineStart);
  return { next, start: start + prefix.length, end: end + prefix.length };
}

/** 可拖动的漂浮便签 — 随手记录技术名词和笔记（轻量 Markdown 编辑器） */
export default function FloatingNote({ initialText, onSave, posKey, onClose }: FloatingNoteProps) {
  const [text, setText] = useState(initialText);
  const [preview, setPreview] = useState(false);
  const [pos, setPos] = useState(() => {
    try {
      const saved = localStorage.getItem(`${posKey}_pos`);
      if (saved) return JSON.parse(saved) as { x: number; y: number };
    } catch { /* ignore */ }
    return { x: Math.max(0, (typeof window !== "undefined" ? window.innerWidth - 340 : 400)), y: 120 };
  });
  const dragging = useRef(false);
  const dragOffset = useRef({ x: 0, y: 0 });
  const posRef = useRef(pos);
  posRef.current = pos;
  const rootRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingSel = useRef<{ start: number; end: number } | null>(null);

  const clamp = (x: number, y: number) => {
    const w = rootRef.current?.offsetWidth ?? 280;
    const h = rootRef.current?.offsetHeight ?? 200;
    return {
      x: Math.max(0, Math.min(x, window.innerWidth - w)),
      y: Math.max(0, Math.min(y, window.innerHeight - h)),
    };
  };

  // 面板切到别的单元时正文跟着换（同一单元的重渲染不动它，避免打字被打断）
  useEffect(() => {
    setText(initialText);
    setPreview(false);
  }, [initialText, posKey]);

  // 工具栏插入后恢复光标（受控 textarea 重渲染后再定位）
  useEffect(() => {
    const sel = pendingSel.current;
    if (sel && textareaRef.current) {
      textareaRef.current.setSelectionRange(sel.start, sel.end);
      pendingSel.current = null;
    }
  }, [text]);

  const runAction = useCallback((action: MdAction) => {
    const el = textareaRef.current;
    if (!el) return;
    const res = applyMdAction(text, el.selectionStart, el.selectionEnd, action);
    pendingSel.current = { start: res.start, end: res.end };
    setText(res.next);
  }, [text]);

  // Auto-save text with debounce
  useEffect(() => {
    const timer = setTimeout(() => onSave(text), 400);
    return () => clearTimeout(timer);
  }, [text, onSave]);

  // Save position to localStorage
  const savePos = useCallback((p: { x: number; y: number }) => {
    try { localStorage.setItem(`${posKey}_pos`, JSON.stringify(p)); } catch { /* ignore */ }
  }, [posKey]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    dragging.current = true;
    dragOffset.current = { x: e.clientX - posRef.current.x, y: e.clientY - posRef.current.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    setPos(clamp(e.clientX - dragOffset.current.x, e.clientY - dragOffset.current.y));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* 已被释放 */ }
    savePos(posRef.current);
  };

  // 键盘用户也能移动（Tab 到标题栏，方向键 10px，Shift 40px）
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 40 : 10;
    const map: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    const d = map[e.key];
    if (!d) return;
    e.preventDefault();
    const next = clamp(posRef.current.x + d[0], posRef.current.y + d[1]);
    setPos(next);
    savePos(next);
  };

  const toolbar: { action: MdAction; label: string; title: string; icon: React.ReactNode }[] = [
    {
      action: "bold", label: "加粗", title: "加粗（**文字**）",
      icon: <span className="font-bold text-xs">B</span>,
    },
    {
      action: "heading", label: "标题", title: "标题（# ）",
      icon: <span className="font-bold text-xs">H</span>,
    },
    {
      action: "bullet", label: "无序列表", title: "无序列表（- ）",
      icon: (
        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
        </svg>
      ),
    },
    {
      action: "ordered", label: "有序列表", title: "有序列表（1. ）",
      icon: <span className="text-[10px] font-semibold">1.</span>,
    },
  ];

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label="随手记"
      className="fixed z-[100] w-[320px] h-[260px] min-w-[200px] min-h-[140px] bg-canvas border border-hairline rounded-xl shadow-lg flex flex-col overflow-hidden resize"
      style={{ left: pos.x, top: pos.y }}
    >
      {/* ── Title bar — drag handle ── */}
      <div
        tabIndex={0}
        role="button"
        aria-label="随手记标题栏，拖动或方向键移动"
        className="flex items-center justify-between px-3 py-2 bg-surface cursor-grab active:cursor-grabbing select-none shrink-0 touch-none focus-visible:outline-2 focus-visible:outline-blue focus-visible:-outline-offset-2"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-1.5">
          <svg className="w-3.5 h-3.5 text-slate" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
            <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
          <span className="text-xs font-semibold text-slate">随手记</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setPreview((v) => !v)}
            aria-label={preview ? "编辑" : "预览"}
            title={preview ? "继续编辑" : "预览 Markdown"}
            className="px-2 h-5 flex items-center justify-center rounded-full text-[11px] font-medium text-slate hover:text-ink hover:bg-canvas transition-colors"
          >
            {preview ? "编辑" : "预览"}
          </button>
          <button
            onClick={onClose}
            aria-label="关闭随手记"
            className="w-5 h-5 flex items-center justify-center rounded-full text-muted hover:text-ink hover:bg-surface transition-colors"
          >
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      {preview ? (
        <div className="flex-1 overflow-auto p-3" aria-label="随手记预览">
          {text.trim() ? (
            <MarkdownContent content={text} />
          ) : (
            <p className="text-sm text-muted">还没有内容，切回「编辑」写点什么吧。</p>
          )}
        </div>
      ) : (
        <>
          {/* ── Markdown 工具栏 ── */}
          <div className="flex items-center gap-0.5 px-2 py-1 border-b border-hairline shrink-0" role="toolbar" aria-label="Markdown 工具栏">
            {toolbar.map((b) => (
              <button
                key={b.action}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => runAction(b.action)}
                aria-label={b.label}
                title={b.title}
                className="w-6 h-6 flex items-center justify-center rounded text-slate hover:text-ink hover:bg-surface transition-colors"
              >
                {b.icon}
              </button>
            ))}
          </div>
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="随手记内容"
            placeholder="支持 Markdown：**加粗**、# 标题、- 列表"
            className="w-full flex-1 resize-none text-sm text-charcoal leading-relaxed bg-transparent p-3 outline-none min-h-[80px]"
          />
        </>
      )}
    </div>
  );
}
