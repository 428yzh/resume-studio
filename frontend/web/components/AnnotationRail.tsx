import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BookmarkSimple } from "@phosphor-icons/react";
import { useAnnotationStore, descendantIds, type Annotation, type NoteAnchor } from "@core/stores/annotationStore";
import { useAuthStore } from "@core/stores/authStore";
import { useLoginPrompt } from "@web/hooks/useLoginPrompt";
import LoadingDots from "@web/components/LoadingDots";
import NoteContextMenu, { type NoteMenuState } from "@web/components/NoteContextMenu";

interface Props {
  skillId: number;
  unitKey: string;
  /** 当前显示的内容块 contentKey 列表（单元层：主讲解 + 当前深入讲解，便签页：该便签页） */
  contentKeys: string[];
  /** 当前页归属：null = 单元层（看顶层便签）；非 null = 某便签页（看它的子便签） */
  parentId: string | null;
  maximized: boolean;
  panelWidth: number;
  askReq: { seq: number; anchor: NoteAnchor } | null;
  onAskConsumed: () => void;
  /** 点便签标题 → 进入它的嵌套讲解页 */
  onOpen: (id: string) => void;
  /** 打开追溯链条独立页 */
  onOpenLineage: () => void;
  /** 打开目录抽屉 */
  onOpenToc: () => void;
  openSignal?: number;
}

const unitKeyOf = (skillId: number, unitKey: string) => `${skillId}__${unitKey}`;

/**
 * 标注式便签栏：卡片式（可直接在卡里追问），点标题进入该便签的嵌套页。
 * - 单元层：列顶层便签（自由提问置顶 + 锚在当前内容块的）
 * - 便签页：列该便签的子便签
 * - 未铺满收成窄条；铺满展开成便签卡
 */
export default function AnnotationRail({
  skillId, unitKey, contentKeys, parentId, maximized, askReq, onAskConsumed, onOpen, onOpenLineage, onOpenToc, openSignal = 0,
}: Props) {
  const user = useAuthStore((s) => s.user);
  const { promptLogin, loginDialog } = useLoginPrompt();
  const uk = unitKeyOf(skillId, unitKey);
  const notes = useAnnotationStore((s) => s.notes[uk]) ?? [];
  const addDraft = useAnnotationStore((s) => s.addDraft);
  const removeNote = useAnnotationStore((s) => s.remove);
  const hydrate = useAnnotationStore((s) => s.hydrate);
  const [menu, setMenu] = useState<NoteMenuState | null>(null);
  /** 滚动 / 缩放后重算锚点在视口中的位置（让便签跟着原文走） */
  const [tick, setTick] = useState(0);
  const areaRef = useRef<HTMLDivElement>(null);
  const freeRef = useRef<HTMLDivElement>(null);
  const [freeH, setFreeH] = useState(0);

  // 首次进单元：从服务端拉这棵便签树（store 自己保证一个单元只拉一次）
  useEffect(() => { void hydrate(skillId, unitKey); }, [hydrate, skillId, unitKey]);

  const railWidth = maximized ? 320 : 30;

  const { freeNotes, anchoredNotes } = useMemo(() => {
    const children = notes.filter((n) => n.parentId === parentId);
    if (parentId !== null) {
      return { freeNotes: [], anchoredNotes: [...children].sort((a, b) => a.createdAt - b.createdAt) };
    }
    const free = children.filter((n) => n.anchor === null);
    const anchored = children
      .filter((n) => n.anchor !== null && contentKeys.includes(n.anchor.contentKey))
      .sort((a, b) => (a.anchor?.start ?? Infinity) - (b.anchor?.start ?? Infinity) || a.createdAt - b.createdAt);
    return { freeNotes: free, anchoredNotes: anchored };
  }, [notes, parentId, contentKeys]);
  const visibleNotes = [...freeNotes, ...anchoredNotes];

  // 便签页里的子便签也都带锚点：位置全部从正文 <mark data-note-id> 现取
  useEffect(() => {
    let raf = 0;
    const bump = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setTick((t) => t + 1));
    };
    window.addEventListener("scroll", bump, true);
    window.addEventListener("resize", bump);
    const ro = new ResizeObserver(bump);
    document.querySelectorAll("[data-hl-container]").forEach((el) => ro.observe(el));
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", bump, true);
      window.removeEventListener("resize", bump);
      ro.disconnect();
    };
  }, [contentKeys]);

  useLayoutEffect(() => {
    setFreeH(freeRef.current?.offsetHeight ?? 0);
  }, [freeNotes, maximized]);

  // 正文里的 mark 是 effect 里注入的：便签变化后补一帧重算位置
  useEffect(() => {
    const id = requestAnimationFrame(() => setTick((t) => t + 1));
    return () => cancelAnimationFrame(id);
  }, [notes, contentKeys, parentId]);

  /** 锚定便签的纵向位置：取正文里对应 mark 的视口 Y；挤在一起时按卡片高度往下让 */
  const positions = useMemo(() => {
    const map = new Map<string, number>();
    const areaTop = areaRef.current?.getBoundingClientRect().top ?? 0;
    let cursor = freeH > 0 ? freeH + 8 : 6;
    const estH = maximized ? 170 : 120;
    const items = anchoredNotes.map((n) => {
      const el = document.querySelector(`mark[data-note-id="${n.id}"]`);
      const top = el ? el.getBoundingClientRect().top - areaTop : cursor;
      return { id: n.id, top };
    }).sort((a, b) => a.top - b.top);
    for (const it of items) {
      const top = Math.max(it.top, cursor);
      map.set(it.id, top);
      cursor = top + estH + 8;
    }
    return map;
  }, [tick, anchoredNotes, maximized, freeH]);

  const openMenu = (e: React.MouseEvent, note: Annotation) => {
    e.preventDefault();
    setMenu({
      id: note.id,
      title: note.title,
      childCount: descendantIds(notes, note.id).size - 1,
      x: e.clientX,
      y: e.clientY,
    });
  };

  // 划词点「问一问」→ 在当前层挂一条空便签（卡片出现，等用户写问题）
  useEffect(() => {
    if (!askReq) return;
    if (!user) { promptLogin(); onAskConsumed(); return; }
    addDraft(skillId, unitKey, {
      title: askReq.anchor.text.slice(0, 12) || "新便签",
      anchor: askReq.anchor,
      parentId,
    });
    onAskConsumed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askReq?.seq]);

  const openFree = () => {
    if (!user) return promptLogin();
    const id = addDraft(skillId, unitKey, { title: "自由提问", anchor: null });
    onOpen(id);
  };

  // 外部触发（费曼浮窗「问一问」）→ 自由提问
  useEffect(() => {
    if (openSignal > 0) openFree();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal]);

  const renderNote = (n: Annotation) =>
    maximized ? (
      <NoteCard
        key={n.id}
        note={n}
        onOpen={() => onOpen(n.id)}
        skillId={skillId}
        unitKey={unitKey}
        onContextMenu={(e) => openMenu(e, n)}
      />
    ) : (
      <button
        key={n.id}
        id={`note-open-${n.id}`}
        onClick={() => onOpen(n.id)}
        onContextMenu={(e) => openMenu(e, n)}
        title={n.title}
        className="mx-auto block max-h-[160px] overflow-hidden rounded-md border border-hairline bg-canvas px-1 py-2 text-[11px] text-slate transition-colors hover:text-ink"
        style={{ writingMode: "vertical-rl", textOrientation: "mixed" }}
      >
        {n.title}
      </button>
    );

  return (
    <>
      <aside
        aria-label="提问便签"
        className="fixed right-0 top-0 z-40 flex h-screen flex-col border-l border-hairline bg-surface pointer-events-auto transition-[width] duration-200 motion-reduce:transition-none"
        style={{ width: railWidth }}
        data-testid="annotation-rail"
      >
        {parentId === null && (
          <button
            onClick={openFree}
            title="自由提问（不锚定文字）"
            aria-label="自由提问"
            className={`shrink-0 border-b border-hairline text-blue font-semibold hover:bg-blue-light/50 transition-colors ${
              maximized ? "flex items-center gap-1.5 px-3 py-2.5 text-[12.5px]" : "flex h-11 items-center justify-center text-lg"
            }`}
          >
            {maximized ? "＋ 自由提问" : "＋"}
          </button>
        )}

        <div ref={areaRef} className="relative flex-1 overflow-hidden">
          {freeNotes.length > 0 && (
            <div
              ref={freeRef}
              className={`max-h-[45%] overflow-y-auto overscroll-contain ${maximized ? "space-y-1.5 p-2" : "space-y-1 p-1"}`}
            >
              {freeNotes.map(renderNote)}
            </div>
          )}
          {anchoredNotes.map((n) => (
            <div
              key={n.id}
              className={`absolute left-0 right-0 ${maximized ? "px-2" : "px-1"}`}
              style={{ top: positions.get(n.id) ?? 0 }}
            >
              {renderNote(n)}
            </div>
          ))}
          {visibleNotes.length === 0 && maximized && (
            <p className="px-3 pt-3 text-[11.5px] leading-relaxed text-muted">
              {parentId === null ? "选中左边的文字点「问一问」，便签会挂在这里。" : "在这条便签的讲解里选中文字提问，会挂在这里。"}
            </p>
          )}
        </div>

        <div className={`shrink-0 border-t border-hairline ${maximized ? "flex items-center" : "flex flex-col"}`}>
          <button
            onClick={onOpenToc}
            title="目录（切换主题）"
            className={`flex flex-1 items-center justify-center gap-1 text-slate hover:text-ink hover:bg-surface transition-colors ${
              maximized ? "py-2 text-[12px]" : "py-2.5 text-[11px]"
            }`}
            style={maximized ? undefined : { writingMode: "vertical-rl", textOrientation: "mixed" }}
          >
            目录
          </button>
          <button
            id="rail-lineage-btn"
            onClick={onOpenLineage}
            title="追溯链条"
            className={`flex flex-1 items-center justify-center gap-1 text-slate hover:text-ink hover:bg-surface transition-colors ${
              maximized ? "py-2 text-[12px] border-l border-hairline" : "py-2.5 text-[11px] border-t border-hairline"
            }`}
            style={maximized ? undefined : { writingMode: "vertical-rl", textOrientation: "mixed" }}
          >
            链条
          </button>
        </div>
      </aside>

      <NoteContextMenu
        menu={menu}
        onDelete={(id) => removeNote(skillId, unitKey, id)}
        onClose={() => setMenu(null)}
      />
      {loginDialog}
    </>
  );
}

/** 便签卡：标题（点=进整页）+ 引用原文 + 最新回答（截断）+ 卡内快速追问 */
function NoteCard({ note, onOpen, skillId, unitKey, onContextMenu }: {
  note: Annotation; onOpen: () => void; skillId: number; unitKey: string;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const ask = useAnnotationStore((s) => s.ask);
  const retry = useAnnotationStore((s) => s.retry);
  const toggleFavorite = useAnnotationStore((s) => s.toggleFavorite);
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [note.messages, note.streaming]);

  const submit = () => {
    const t = draft.trim();
    if (!t || note.streaming) return;
    setDraft("");
    void ask(skillId, unitKey, note.id, t);
  };
  const lastAi = [...note.messages].reverse().find((m) => m.role === "ai" && m.content);

  return (
    <div className="rounded-lg border border-hairline bg-canvas" aria-busy={note.streaming} onContextMenu={onContextMenu}>
      <div className="flex items-start gap-0.5 px-2.5 pt-2">
        <button id={`note-open-${note.id}`} onClick={onOpen} className="min-w-0 flex-1 text-left" title="进入这条便签的讲解页">
          <div className="flex items-center gap-1">
            {note.anchor === null && <span className="shrink-0 rounded bg-blue-light px-1 text-[9px] text-blue">自由</span>}
            <span className="truncate text-[12.5px] font-medium text-ink">{note.title}</span>
            <span className="ml-auto shrink-0 text-[10px] text-blue">展开 ↗</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => toggleFavorite(skillId, unitKey, note.id)}
          aria-pressed={!!note.favorite}
          aria-label={note.favorite ? "取消收藏问一问" : "收藏问一问"}
          title={note.favorite ? "取消收藏问一问" : "收藏问一问"}
          className={`shrink-0 rounded p-0.5 transition-colors ${
            note.favorite ? "text-blue hover:bg-blue-light" : "text-muted hover:bg-surface hover:text-ink"
          }`}
        >
          <BookmarkSimple size={13} weight={note.favorite ? "fill" : "regular"} />
        </button>
      </div>
      {note.anchor && (
        <p className="mx-2.5 mt-1 border-l-2 border-amber/60 pl-2 text-[10.5px] leading-relaxed text-muted line-clamp-2">
          {note.anchor.text}
        </p>
      )}
      <div ref={scrollRef} className="mx-2.5 mt-1 max-h-[16vh] overflow-y-auto">
        {note.streaming && !lastAi ? (
          <LoadingDots label="" />
        ) : lastAi ? (
          <p className="whitespace-pre-wrap text-[11.5px] leading-relaxed text-charcoal line-clamp-4">
            {lastAi.content.replace(/[#*`>]/g, "").slice(0, 200)}
          </p>
        ) : note.error ? (
          <button onClick={() => void retry(skillId, unitKey, note.id)} className="text-[11px] text-red hover:underline">
            出错了，点此重试
          </button>
        ) : (
          <p className="text-[11px] text-muted">在下面输入你的问题。</p>
        )}
      </div>
      <div className="flex items-end gap-1.5 p-2">
        <textarea
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
          }}
          disabled={note.streaming}
          aria-label={`在便签「${note.title}」中追问`}
          placeholder="追问…"
          className="flex-1 resize-none rounded-lg border border-hairline bg-canvas px-2 py-1 text-[12px] leading-relaxed outline-none focus:border-blue disabled:opacity-50"
        />
        <button
          onClick={submit}
          disabled={note.streaming || !draft.trim()}
          className="shrink-0 rounded-full bg-blue px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-blue/90 disabled:opacity-40 transition-colors"
        >
          发送
        </button>
      </div>
    </div>
  );
}
