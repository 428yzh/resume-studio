import { useEffect, useRef, useState } from "react";
import { BookmarkSimple } from "@phosphor-icons/react";
import { useAnnotationStore } from "@core/stores/annotationStore";
import type { NoteAnchor } from "@core/stores/annotationStore";
import HighlightableMarkdown from "@web/components/HighlightableMarkdown";
import LoadingDots from "@web/components/LoadingDots";
import AIErrorBox from "@web/components/AIErrorBox";

interface Props {
  noteId: string;
  skillId: number;
  unitKey: string;
  maximized: boolean;
  panelWidth: number;
  railWidth: number;
  /** 返回上一层（父便签页 / 单元学习） */
  onBack: () => void;
  /** 在便签页里划词点「问一问」→ 交给便签栏挂子便签 */
  onSelect: (anchor: NoteAnchor) => void;
}

const unitKeyOf = (skillId: number, unitKey: string) => `${skillId}__${unitKey}`;

/**
 * 便签的嵌套讲解页：把这条便签的问答当正文，可以在正文里再划词、标记、问一问（=子便签）。
 * 与主学习窗口共用同一右侧便签栏，返回回到上一层。
 */
export default function NotePage({ noteId, skillId, unitKey, maximized, panelWidth, railWidth, onBack, onSelect }: Props) {
  const uk = unitKeyOf(skillId, unitKey);
  const note = useAnnotationStore((s) => s.notes[uk])?.find((n) => n.id === noteId) ?? null;
  const ask = useAnnotationStore((s) => s.ask);
  const retry = useAnnotationStore((s) => s.retry);
  const rename = useAnnotationStore((s) => s.rename);
  const toggleFavorite = useAnnotationStore((s) => s.toggleFavorite);
  const [draft, setDraft] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const cancelRename = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const wasStreaming = useRef(false);
  const [announce, setAnnounce] = useState("");

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [note?.messages, note?.streaming]);

  // 打开便签页时把焦点移到标题（读屏/键盘用户不丢位置）
  useEffect(() => {
    setEditingTitle(false);
    headingRef.current?.focus();
  }, [noteId]);

  // 流式回答不逐 token 播报，只在结束时说一次
  useEffect(() => {
    if (wasStreaming.current && !note?.streaming && !note?.error) setAnnounce("回答已生成");
    wasStreaming.current = !!note?.streaming;
  }, [note?.streaming, note?.error]);

  if (!note) return null;
  const contentKey = `note:${note.id}`;

  const submit = () => {
    const t = draft.trim();
    if (!t || note.streaming) return;
    setDraft("");
    void ask(skillId, unitKey, note.id, t);
  };

  const startRename = () => {
    cancelRename.current = false;
    setTitleDraft(note.title);
    setEditingTitle(true);
  };
  const commitRename = () => {
    if (cancelRename.current) { cancelRename.current = false; return; }
    const t = titleDraft.trim();
    if (t && t !== note.title) rename(skillId, unitKey, note.id, t);
    setEditingTitle(false);
    requestAnimationFrame(() => headingRef.current?.focus());
  };

  return (
    <div
      role="region"
      aria-labelledby="note-page-title"
      className="fixed top-0 z-[45] flex h-screen flex-col bg-canvas pointer-events-auto"
      style={{ right: railWidth, width: maximized ? `calc(100vw - ${railWidth}px)` : panelWidth - railWidth }}
      data-testid="note-page"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-hairline px-5 py-3">
        <button onClick={onBack} className="shrink-0 text-[12px] text-slate hover:text-ink transition-colors">← 返回</button>
        <h3 id="note-page-title" ref={headingRef} tabIndex={-1} className="flex min-w-0 items-center text-[14px] font-semibold text-ink outline-none focus-visible:underline">
          {editingTitle ? (
            <input
              autoFocus
              value={titleDraft}
              maxLength={40}
              aria-label="编辑便签主题"
              onChange={(e) => setTitleDraft(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur(); }
                if (e.key === "Escape") { e.preventDefault(); cancelRename.current = true; setEditingTitle(false); }
              }}
              className="min-w-0 flex-1 rounded-md border border-blue bg-canvas px-1.5 py-0.5 text-[14px] font-semibold text-ink outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={startRename}
              title="点击修改主题"
              aria-label={`编辑主题：${note.title || "未命名"}`}
              className="min-w-0 truncate text-left transition-colors hover:text-blue"
            >
              {note.title || "未命名"}
            </button>
          )}
        </h3>
        <button
          type="button"
          onClick={() => toggleFavorite(skillId, unitKey, note.id)}
          aria-pressed={!!note.favorite}
          aria-label={note.favorite ? "取消收藏问一问" : "收藏问一问"}
          title={note.favorite ? "取消收藏问一问" : "收藏问一问（可在问一问收藏里直达）"}
          className={`shrink-0 rounded-full p-1 transition-colors ${
            note.favorite ? "text-blue hover:bg-blue-light" : "text-muted hover:bg-surface hover:text-ink"
          }`}
        >
          <BookmarkSimple size={16} weight={note.favorite ? "fill" : "regular"} />
        </button>
        {note.anchor && (
          <span className="ml-auto hidden shrink-0 truncate text-[10.5px] text-muted md:inline" title={note.anchor.text}>
            引自：{note.anchor.text.slice(0, 24)}
          </span>
        )}
      </div>

      <span className="sr-only" role="status" aria-live="polite">{announce}</span>
      <div ref={scrollRef} aria-busy={note.streaming} className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-6 py-5">
        {note.messages.length === 0 && !note.error && (
          <p className="text-[13px] text-slate">在下面输入你的问题，会在这一页展开讲解。</p>
        )}
        {note.messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="rounded-lg bg-blue-light/50 px-4 py-2 text-[13.5px] font-medium text-ink">
              {m.content}
            </div>
          ) : m.content ? (
            <div key={i} className="text-[14px] leading-relaxed">
              <HighlightableMarkdown
                contentKey={contentKey}
                markdown={m.content}
                onAsk={(sel) => onSelect({ contentKey, text: sel.text, start: sel.start, end: sel.end })}
              />
            </div>
          ) : note.streaming ? (
            <div key={i} className="py-2"><LoadingDots label="" /></div>
          ) : null
        )}
        {note.error && <AIErrorBox message={note.error} onRetry={() => void retry(skillId, unitKey, note.id)} retryLabel="重试" />}
      </div>

      <div className="shrink-0 border-t border-hairline px-4 py-3">
        <div className="flex items-end gap-2">
          <textarea
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
            }}
            disabled={note.streaming}
            aria-label="在这条便签里继续提问"
            placeholder="在这条便签里继续问…（Shift+Enter 换行）"
            className="flex-1 resize-none rounded-lg border border-hairline bg-canvas px-3 py-2 text-sm leading-relaxed outline-none focus:border-blue disabled:opacity-50"
          />
          <button
            onClick={submit}
            disabled={note.streaming || !draft.trim()}
            className="shrink-0 rounded-full bg-blue px-4 py-2 text-sm font-semibold text-white hover:bg-blue/90 disabled:opacity-40 transition-colors"
          >
            发送
          </button>
        </div>
      </div>
    </div>
  );
}
