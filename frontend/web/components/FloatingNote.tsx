import { useState, useCallback, useRef, useEffect } from "react";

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

/** 可拖动的漂浮便签 — 随手记录技术名词和笔记 */
export default function FloatingNote({ initialText, onSave, posKey, onClose }: FloatingNoteProps) {
  const [text, setText] = useState(initialText);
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

  const clamp = (x: number, y: number) => {
    const w = rootRef.current?.offsetWidth ?? 280;
    const h = rootRef.current?.offsetHeight ?? 200;
    return {
      x: Math.max(0, Math.min(x, window.innerWidth - w)),
      y: Math.max(0, Math.min(y, window.innerHeight - h)),
    };
  };

  // 面板切到别的单元时正文跟着换（同一单元的重渲染不动它，避免打字被打断）
  useEffect(() => { setText(initialText); }, [initialText, posKey]);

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

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label="随手记"
      className="fixed z-[100] w-[280px] h-[200px] min-w-[180px] min-h-[120px] bg-canvas border border-hairline rounded-xl shadow-lg flex flex-col overflow-auto resize"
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

      {/* ── Textarea ── */}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="随手记内容"
        className="w-full flex-1 resize-none text-sm text-charcoal leading-relaxed bg-transparent p-3 outline-none min-h-[80px]"
      />
    </div>
  );
}
