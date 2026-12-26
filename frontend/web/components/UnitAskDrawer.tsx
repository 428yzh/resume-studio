import { useCallback, useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useChatStore, chatRoomKey } from "@core/stores/chatStore";
import MarkdownContent from "./MarkdownContent";
import LoadingDots from "./LoadingDots";
import AIErrorBox from "./AIErrorBox";

/**
 * 费曼房间里的「问一问」。
 * 和单元学习面板里的问一问是同一个会话（chatStore key = skillId__unitKey，localStorage 保留），
 * 样式也沿用同一套抽屉（可拖宽 / 放大 / 建议问题）。
 */
export default function UnitAskDrawer({
  open, onClose, skillId, unitKey, suggestions = [],
}: {
  open: boolean;
  onClose: () => void;
  skillId: number;
  unitKey: string;
  suggestions?: string[];
}) {
  const key = chatRoomKey(skillId, unitKey);
  const room = useChatStore((s) => s.rooms[key]);
  const openChat = useChatStore((s) => s.open);
  const ask = useChatStore((s) => s.ask);
  const retry = useChatStore((s) => s.retry);
  const [text, setText] = useState("");
  const [width, setWidth] = useState(440);
  const [maximized, setMaximized] = useState(false);
  const dragRef = useRef({ x: 0, width: 440 });
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) void openChat(skillId, unitKey);
  }, [open, skillId, unitKey, openChat]);

  useEffect(() => {
    const el = scrollRef.current;
    if (open && el) el.scrollTop = el.scrollHeight;
  }, [open, room?.messages, room?.streaming]);

  const handleDragStart = useCallback((e: ReactMouseEvent) => {
    e.preventDefault();
    dragRef.current = { x: e.clientX, width };
    const onMove = (ev: MouseEvent) => {
      const diff = dragRef.current.x - ev.clientX;
      setWidth(Math.max(360, Math.min(window.innerWidth - 80, dragRef.current.width + diff)));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [width]);

  const send = (value = text) => {
    const content = value.trim();
    if (!content || !room?.opened || room.streaming) return;
    setText("");
    void ask(skillId, unitKey, content);
  };

  if (!open) return null;
  return (
    <>
      <div className="fixed inset-0 z-[55] bg-transparent" onClick={onClose} aria-hidden />
      <div
        className={`fixed right-0 top-0 z-[60] flex h-screen flex-col bg-canvas ${
          maximized ? "" : "border-l border-hairline shadow-[-8px_0_40px_rgba(0,0,0,0.08)]"
        }`}
        style={{ width: maximized ? "100vw" : width, transition: "width 200ms ease" }}
        data-testid="notes-chat"
      >
        {!maximized && (
          <div
            className="group absolute left-0 top-0 z-10 h-full w-[5px] cursor-col-resize"
            onMouseDown={handleDragStart}
            title="拖动调整宽度"
          >
            <div className="absolute left-0 top-1/2 h-8 w-full -translate-y-1/2 rounded-r bg-transparent transition-colors group-hover:bg-blue/30" />
          </div>
        )}

        <div className={`flex shrink-0 items-center justify-between gap-2 border-b border-hairline ${maximized ? "mx-auto w-full max-w-[1120px] px-8 py-4" : "px-5 py-4"}`}>
          <h3 className="text-sm font-semibold text-ink">问一问</h3>
          <div className="flex shrink-0 items-center">
            <button
              onClick={() => setMaximized((v) => !v)}
              className="mr-3 text-muted transition-colors hover:text-ink"
              aria-label={maximized ? "还原" : "放大到全屏"}
              title={maximized ? "还原" : "放大到全屏"}
            >
              {maximized ? (
                <svg className="w-[15px] h-[15px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 9V4.5M9 9H4.5M15 9h4.5M15 9V4.5M9 15v4.5M9 15H4.5M15 15h4.5M15 15v4.5" />
                </svg>
              ) : (
                <svg className="w-[15px] h-[15px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15" />
                </svg>
              )}
            </button>
            <button
              onClick={onClose}
              aria-label="关闭"
              className="shrink-0 text-xl leading-none text-muted transition-colors hover:text-ink"
            >
              ×
            </button>
          </div>
        </div>

        <div ref={scrollRef} className={`flex-1 space-y-3 overflow-y-auto ${maximized ? "mx-auto w-full max-w-[900px] px-8 py-5" : "px-5 py-4"}`}>
          {room?.messages.length ? (
            <>
              {room.messages.map((m, i) =>
                m.role === "ai" && !m.content ? (
                  room.streaming ? (
                    <div key={i} className="flex justify-start">
                      <div className="rounded-2xl rounded-tl-sm border border-hairline bg-surface px-3.5 py-2.5">
                        <LoadingDots label="" />
                      </div>
                    </div>
                  ) : null
                ) : (
                  <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${
                        m.role === "user"
                          ? "rounded-tr-sm bg-blue text-sm leading-relaxed whitespace-pre-wrap text-white"
                          : "rounded-tl-sm border border-hairline bg-surface text-charcoal"
                      }`}
                    >
                      {m.role === "user" ? m.content : <MarkdownContent content={m.content} />}
                    </div>
                  </div>
                ),
              )}
              {room.error && (
                <AIErrorBox message={room.error} onRetry={() => void retry(skillId, unitKey)} retryLabel="重试" />
              )}
            </>
          ) : room?.error ? (
            <AIErrorBox message={room.error} onRetry={() => void retry(skillId, unitKey)} retryLabel="再试一次" />
          ) : (
            <div className="pt-3">
              <p className="text-[13px] leading-relaxed text-slate">
                这块内容有不清楚的，直接问。它知道这块的知识点和已经生成的讲解。
              </p>
              {suggestions.length > 0 && (
                <div className="mt-3 flex flex-col gap-2">
                  {suggestions.map((q) => (
                    <button
                      key={q}
                      onClick={() => send(q)}
                      disabled={room?.streaming}
                      className="rounded-lg border border-hairline bg-canvas px-3 py-2 text-left text-[12.5px] text-charcoal transition-colors hover:border-blue/40 hover:text-ink disabled:opacity-40"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className={`shrink-0 border-t border-hairline ${maximized ? "mx-auto w-full max-w-[1120px] px-8 py-3" : "px-4 py-3"}`}>
          <div className="flex items-end gap-2">
            <textarea
              rows={1}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
              disabled={!room?.opened || room.streaming}
              placeholder={room?.opened ? "问它点什么…（Shift+Enter 换行）" : "打开中…"}
              className="flex-1 resize-none rounded-lg border border-hairline bg-canvas px-3 py-2 text-sm leading-relaxed outline-none focus:border-blue disabled:opacity-50"
            />
            <button
              onClick={() => send()}
              disabled={!room?.opened || room.streaming || !text.trim()}
              className="shrink-0 rounded-full bg-blue px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue/90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              发送
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
