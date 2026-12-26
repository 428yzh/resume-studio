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

function splitLines(text: string): string[] {
  const parts = text.replace(/\r\n?/g, "\n").split("\n");
  return parts.length ? parts : [""];
}

/** 在单行原文上执行工具栏动作，返回新文本与新光标位置（纯函数，可单测） */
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
  const line = text;
  const exists =
    action === "heading"
      ? /^#{1,6}\s/.test(line)
      : action === "bullet"
        ? /^[-*+]\s/.test(line)
        : /^\d+[.)]\s/.test(line);
  if (exists) return { next: text, start, end };
  const prefix = action === "heading" ? "# " : action === "bullet" ? "- " : "1. ";
  return { next: prefix + text, start: start + prefix.length, end: end + prefix.length };
}

/**
 * 可拖动的漂浮便签（随手记）— 实时渲染 Markdown 编辑器：
 * 光标所在的那一行显示原文（如 `## 标题`），其它行实时按 Markdown 渲染；
 * 点到哪一行就编辑哪一行，回车拆行、行首退格合并回上一行。
 */
export default function FloatingNote({ initialText, onSave, posKey, onClose }: FloatingNoteProps) {
  const [lines, setLines] = useState<string[]>(() => splitLines(initialText));
  const [active, setActive] = useState(0);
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
  // 注意：onSave 回写后父组件会把 initialText 更新成我们刚保存的文本，不能顺手把 active 重置为 0
  useEffect(() => {
    setLines((prev) => (prev.join("\n") === initialText ? prev : splitLines(initialText)));
  }, [initialText]);

  // 只有切单元（posKey 变化）才回到第一行
  const prevPosKey = useRef(posKey);
  useEffect(() => {
    if (prevPosKey.current !== posKey) {
      prevPosKey.current = posKey;
      setActive(0);
    }
  }, [posKey]);

  // 行数变少时把活动行夹回有效范围
  useEffect(() => {
    if (active >= lines.length) setActive(Math.max(0, lines.length - 1));
  }, [active, lines.length]);

  // 切行 / 工具栏插入后：聚焦、恢复光标、自适应高度
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.focus();
    if (pendingSel.current) {
      const start = Math.min(pendingSel.current.start, ta.value.length);
      const end = Math.min(pendingSel.current.end, ta.value.length);
      ta.setSelectionRange(start, end);
      pendingSel.current = null;
    }
    ta.style.height = "auto";
    if (ta.scrollHeight) ta.style.height = `${ta.scrollHeight}px`;
  }, [active, lines]);

  const runAction = useCallback((action: MdAction) => {
    const el = textareaRef.current;
    if (!el) return;
    const line = lines[active] ?? "";
    const res = applyMdAction(line, el.selectionStart, el.selectionEnd, action);
    pendingSel.current = { start: res.start, end: res.end };
    setLines((prev) => prev.map((l, i) => (i === active ? res.next : l)));
  }, [lines, active]);

  const activateLine = useCallback((idx: number) => {
    const line = lines[idx] ?? "";
    pendingSel.current = { start: line.length, end: line.length };
    setActive(idx);
  }, [lines]);

  const handleActiveChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const v = e.target.value;
    if (!v.includes("\n")) {
      setLines((prev) => prev.map((l, i) => (i === active ? v : l)));
      return;
    }
    // 多行粘贴：拆成多行，光标落到最后一段末尾
    const parts = v.split("\n");
    setLines((prev) => [...prev.slice(0, active), ...parts, ...prev.slice(active + 1)]);
    pendingSel.current = { start: parts[parts.length - 1].length, end: parts[parts.length - 1].length };
    setActive(active + parts.length - 1);
  };

  const handleActiveKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const line = lines[active] ?? "";
    const start = el.selectionStart;
    const end = el.selectionEnd;

    if (e.key === "Enter") {
      e.preventDefault();
      const left = line.slice(0, start);
      const right = line.slice(end);
      setLines((prev) => [...prev.slice(0, active), left, right, ...prev.slice(active + 1)]);
      pendingSel.current = { start: 0, end: 0 };
      setActive(active + 1);
      return;
    }
    if (e.key === "Backspace" && start === 0 && end === 0 && active > 0) {
      e.preventDefault();
      const prevLine = lines[active - 1] ?? "";
      setLines((prev) => [...prev.slice(0, active - 1), prevLine + line, ...prev.slice(active + 1)]);
      pendingSel.current = { start: prevLine.length, end: prevLine.length };
      setActive(active - 1);
      return;
    }
    if (e.key === "Delete" && start === line.length && end === line.length && active < lines.length - 1) {
      e.preventDefault();
      const nextLine = lines[active + 1] ?? "";
      setLines((prev) => [...prev.slice(0, active), line + nextLine, ...prev.slice(active + 2)]);
      pendingSel.current = { start: line.length, end: line.length };
      return;
    }
    if (e.key === "ArrowUp" && active > 0) {
      e.preventDefault();
      const col = Math.min(start, (lines[active - 1] ?? "").length);
      pendingSel.current = { start: col, end: col };
      setActive(active - 1);
      return;
    }
    if (e.key === "ArrowDown" && active < lines.length - 1) {
      e.preventDefault();
      const col = Math.min(start, (lines[active + 1] ?? "").length);
      pendingSel.current = { start: col, end: col };
      setActive(active + 1);
    }
  };

  const text = lines.join("\n");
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
        <span className="ml-auto text-[10px] text-muted pr-1 select-none">当前行显示原文，换行即渲染</span>
      </div>

      {/* ── 实时渲染正文 ── */}
      <div className="flex-1 overflow-auto p-3 text-sm leading-relaxed" aria-label="随手记正文">
        {lines.map((line, i) =>
          i === active ? (
            <textarea
              key={`line-${i}`}
              ref={textareaRef}
              value={line}
              rows={1}
              onChange={handleActiveChange}
              onKeyDown={handleActiveKeyDown}
              aria-label="随手记内容"
              placeholder={lines.length === 1 && !line ? "支持 Markdown：**加粗**、# 标题、- 列表" : undefined}
              className="block w-full resize-none overflow-hidden bg-blue-light/30 rounded px-1 -mx-1 text-sm text-charcoal leading-relaxed outline-none"
            />
          ) : (
            <div
              key={`line-${i}`}
              data-note-line={i}
              tabIndex={0}
              role="button"
              aria-label={`编辑第 ${i + 1} 行`}
              onClick={() => activateLine(i)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  activateLine(i);
                }
              }}
              className="cursor-text rounded px-1 -mx-1 min-h-[1.625rem] focus-visible:outline-2 focus-visible:outline-blue"
            >
              {line.trim() ? <MarkdownContent content={line} /> : null}
            </div>
          )
        )}
      </div>
    </div>
  );
}
