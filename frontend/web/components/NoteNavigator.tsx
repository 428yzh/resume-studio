import { useEffect, useMemo, useRef, useState } from "react";
import { useAnnotationStore, descendantIds, type Annotation } from "@core/stores/annotationStore";
import NoteContextMenu, { type NoteMenuState } from "@web/components/NoteContextMenu";

/**
 * 便签树的两种视图：
 * - LineagePage：追溯链条独立页（父便签 → 子便签缩进树，点任意节点跳到它的讲解页）
 * - NoteTocDrawer：目录抽屉（本单元顶层主题列表，快速切换）
 * 两者共用同一份 notes（parentId 组树），只读展示。
 */

const unitKeyOf = (skillId: number, unitKey: string) => `${skillId}__${unitKey}`;

/** 从根到 id 的祖先链（含自身），用于把 noteStack 直接设到某个便签页 */
function ancestorsPath(list: Annotation[], id: string): string[] {
  const byId = new Map(list.map((a) => [a.id, a]));
  const path: string[] = [];
  let cur: string | null = id;
  while (cur) {
    const n = byId.get(cur);
    if (!n) break;
    path.unshift(n.id);
    cur = n.parentId;
  }
  return path;
}

const CARD_W = 260;
const CARD_H = 132;
const GAP_X = 96;
const GAP_Y = 40;

interface Pt { x: number; y: number }

/** 左→右分层布局：同一深度一列、按出现顺序往下排；父在左、子在右 */
function layoutMap(byParent: Map<string | null, Annotation[]>, roots: Annotation[]) {
  const pos = new Map<string, Pt>();
  const rows: Record<number, number> = {};
  let maxDepth = 0;
  const walk = (n: Annotation, depth: number) => {
    const row = rows[depth] ?? 0;
    rows[depth] = row + 1;
    pos.set(n.id, { x: depth * (CARD_W + GAP_X), y: row * (CARD_H + GAP_Y) });
    if (depth > maxDepth) maxDepth = depth;
    for (const c of byParent.get(n.id) ?? []) walk(c, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  const maxRows = Math.max(1, ...Object.values(rows));
  return {
    pos,
    width: (maxDepth + 1) * CARD_W + maxDepth * GAP_X + 48,
    height: maxRows * (CARD_H + GAP_Y) + 48,
  };
}

/** 地图上的一张便签卡：标题 + 最近一条提问 + 最新回答摘要，点开进入讲解页 */
function MapNode({ note, x, y, active, onOpen, onContextMenu }: {
  note: Annotation; x: number; y: number; active: boolean; onOpen: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const lastUser = [...note.messages].reverse().find((m) => m.role === "user")?.content ?? note.anchor?.text ?? "";
  const lastAi = [...note.messages].reverse().find((m) => m.role === "ai" && m.content)?.content ?? "";
  return (
    <button
      onClick={onOpen}
      onContextMenu={onContextMenu}
      title={note.title || "未命名"}
      aria-label={`打开便签：${note.title || "未命名"}`}
      data-testid="map-node"
      className={`absolute z-10 flex flex-col overflow-hidden rounded-xl border bg-canvas p-3 text-left transition-shadow hover:shadow-md ${
        active ? "border-blue ring-2 ring-blue/30" : "border-hairline"
      }`}
      style={{ left: x, top: y, width: CARD_W, height: CARD_H }}
    >
      <div className="flex items-center gap-1.5">
        {note.anchor === null && <span className="shrink-0 rounded bg-blue-light px-1 text-[9px] text-blue">自由</span>}
        <span className="truncate text-[13px] font-semibold text-ink">{note.title || "未命名"}</span>
      </div>
      <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-relaxed text-charcoal">
        {lastUser || "（还没提问）"}
      </p>
      {lastAi && (
        <p className="mt-1 line-clamp-3 text-[11px] leading-relaxed text-muted">
          {lastAi.replace(/[#*`>]/g, "")}
        </p>
      )}
    </button>
  );
}

function useTree(skillId: number, unitKey: string) {
  const list = useAnnotationStore((s) => s.notes[unitKeyOf(skillId, unitKey)]) ?? [];
  return useMemo(() => {
    const byParent = new Map<string | null, Annotation[]>();
    for (const n of list) {
      const arr = byParent.get(n.parentId) ?? [];
      arr.push(n);
      byParent.set(n.parentId, arr);
    }
    for (const arr of byParent.values()) arr.sort((a, b) => a.createdAt - b.createdAt);
    return { list, byParent, roots: byParent.get(null) ?? [] };
  }, [list]);
}

interface LineageProps {
  skillId: number;
  unitKey: string;
  maximized: boolean;
  panelWidth: number;
  railWidth: number;
  /** 当前打开的便签页（高亮它在图上的节点） */
  activeNoteId?: string | null;
  onOpen: (path: string[]) => void;
  onClose: () => void;
}

/** 追溯链条：卡片地图（父便签在左、子便签在右用连线相连），点卡片进它的讲解页 */
export function LineagePage({ skillId, unitKey, maximized, panelWidth, railWidth, activeNoteId, onOpen, onClose }: LineageProps) {
  const { list, byParent, roots } = useTree(skillId, unitKey);
  const { pos, width, height } = useMemo(() => layoutMap(byParent, roots), [byParent, roots]);
  const nodes = list.filter((n) => pos.has(n.id));
  const edges = nodes.filter((n) => n.parentId && pos.has(n.parentId));
  const removeNote = useAnnotationStore((s) => s.remove);
  const [menu, setMenu] = useState<NoteMenuState | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => { headingRef.current?.focus(); }, []);

  const openMenu = (e: React.MouseEvent, note: Annotation) => {
    e.preventDefault();
    setMenu({
      id: note.id,
      title: note.title,
      childCount: descendantIds(list, note.id).size - 1,
      x: e.clientX,
      y: e.clientY,
    });
  };

  return (
    <>
      <div
      role="region"
      aria-labelledby="lineage-title"
      className="fixed top-0 z-[46] flex h-screen flex-col bg-canvas pointer-events-auto"
      style={{ right: railWidth, width: maximized ? `calc(100vw - ${railWidth}px)` : panelWidth - railWidth }}
      data-testid="lineage-page"
    >
      <div className="flex shrink-0 items-center gap-3 border-b border-hairline px-5 py-3">
        <button onClick={onClose} className="shrink-0 text-[12px] text-slate hover:text-ink transition-colors">← 关闭</button>
        <h3 id="lineage-title" ref={headingRef} tabIndex={-1} className="text-[14px] font-semibold text-ink outline-none focus-visible:underline">追溯链条</h3>
        <span className="ml-auto text-[11px] text-muted">{list.length} 条便签 · 点卡片进入讲解</span>
      </div>
      <div className="flex-1 overflow-auto bg-surface/40 p-4">
        {roots.length === 0 ? (
          <p className="px-3 pt-4 text-[12.5px] text-muted">还没有便签。在左边选中文字点「问一问」，这里会长出提问链条。</p>
        ) : (
          <div className="relative" style={{ width, height }}>
            <svg width={width} height={height} className="pointer-events-none absolute inset-0">
              <defs>
                <marker id="lineage-arrow" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
                  <path d="M0,0 L8,4 L0,8 Z" fill="#d4d4d4" />
                </marker>
              </defs>
              {edges.map((n) => {
                const p = pos.get(n.parentId!)!;
                const c = pos.get(n.id)!;
                const x1 = p.x + CARD_W;
                const y1 = p.y + CARD_H / 2;
                const x2 = c.x;
                const y2 = c.y + CARD_H / 2;
                const mx = (x1 + x2) / 2;
                return (
                  <path
                    key={n.id}
                    d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                    fill="none" stroke="#d4d4d4" strokeWidth={1.5} markerEnd="url(#lineage-arrow)"
                  />
                );
              })}
            </svg>
            {nodes.map((n) => {
              const p = pos.get(n.id)!;
              return (
                <MapNode
                  key={n.id}
                  note={n}
                  x={p.x}
                  y={p.y}
                  active={n.id === activeNoteId}
                  onOpen={() => onOpen(ancestorsPath(list, n.id))}
                  onContextMenu={(e) => openMenu(e, n)}
                />
              );
            })}
          </div>
        )}
      </div>
      <NoteContextMenu
        menu={menu}
        onDelete={(id) => removeNote(skillId, unitKey, id)}
        onClose={() => setMenu(null)}
      />
      </div>
    </>
  );
}

interface TocProps {
  skillId: number;
  unitKey: string;
  onOpen: (path: string[]) => void;
  onClose: () => void;
}

/** 目录抽屉：本单元顶层主题（自由提问 + 锚定在内容上的），点一下切换过去 */
export function NoteTocDrawer({ skillId, unitKey, onOpen, onClose }: TocProps) {
  const { list, roots, byParent } = useTree(skillId, unitKey);
  const removeNote = useAnnotationStore((s) => s.remove);
  const [menu, setMenu] = useState<NoteMenuState | null>(null);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    // closedby 尚不支持的浏览器：手动补「点遮罩关闭」
    if ("closedBy" in HTMLDialogElement.prototype) return;
    const onClick = (e: MouseEvent) => {
      if (e.target !== el) return;
      const r = el.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) el.close();
    };
    el.addEventListener("click", onClick);
    return () => el.removeEventListener("click", onClick);
  }, []);

  const openMenu = (e: React.MouseEvent, note: Annotation) => {
    e.preventDefault();
    setMenu({
      id: note.id,
      title: note.title,
      childCount: descendantIds(list, note.id).size - 1,
      x: e.clientX,
      y: e.clientY,
    });
  };

  return (
    <dialog
      ref={ref}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="note-toc-title"
      onClose={onClose}
      className="note-drawer fixed inset-y-0 left-0 m-0 h-[100dvh] max-h-none w-[300px] max-w-[85vw] flex-col overflow-hidden border-0 border-r border-hairline bg-canvas p-0 open:flex"
      data-testid="note-toc"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-hairline px-4 py-3">
        <h3 id="note-toc-title" className="text-[14px] font-semibold text-ink">目录</h3>
        <button onClick={() => ref.current?.close()} autoFocus aria-label="关闭" className="text-muted hover:text-ink transition-colors text-xl leading-none">×</button>
      </div>
      <div className="flex-1 overflow-y-auto overscroll-contain p-2">
        {roots.length === 0 ? (
          <p className="px-2 pt-3 text-[12px] text-muted">本单元还没有主题便签。</p>
        ) : (
          roots.map((n) => {
            const kids = byParent.get(n.id)?.length ?? 0;
            return (
              <button
                key={n.id}
                onClick={() => onOpen([n.id])}
                onContextMenu={(e) => openMenu(e, n)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface transition-colors"
              >
                {n.anchor === null && (
                  <span className="shrink-0 rounded bg-blue-light px-1 text-[9px] text-blue">自由</span>
                )}
                <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{n.title || "未命名"}</span>
                {kids > 0 && <span className="shrink-0 text-[10px] text-muted">{kids} 子</span>}
              </button>
            );
          })
        )}
      </div>
      <NoteContextMenu
        menu={menu}
        onDelete={(id) => removeNote(skillId, unitKey, id)}
        onClose={() => setMenu(null)}
      />
    </dialog>
  );
}
