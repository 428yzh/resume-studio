import { useEffect, useRef, useState } from "react";
import ConfirmDialog from "./ConfirmDialog";

export interface NoteMenuState {
  id: string;
  title: string;
  childCount: number;
  x: number;
  y: number;
}

interface Props {
  menu: NoteMenuState | null;
  onDelete: (id: string) => void;
  onClose: () => void;
}

/** 便签右键菜单（原生 popover，点外部 / Esc 关闭）；删除前弹确认，子便签一并删除 */
export default function NoteContextMenu({ menu, onDelete, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  /** 菜单关闭后仍保留目标，确认框要用 */
  const targetRef = useRef<NoteMenuState | null>(null);
  const suppressClose = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const confirmingRef = useRef(false);
  confirmingRef.current = confirming;
  if (menu) targetRef.current = menu;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!menu) {
      if (el.matches(":popover-open")) el.hidePopover();
      return;
    }
    if (!el.matches(":popover-open")) {
      try { el.showPopover(); } catch { return; }
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - w - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - h - 8))}px`;
  }, [menu]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onToggle = (e: Event) => {
      if ((e as Event & { newState?: string }).newState !== "closed") return;
      // 自己为了弹确认框而关闭的，不算用户关闭
      if (!suppressClose.current && !confirmingRef.current) onClose();
    };
    el.addEventListener("toggle", onToggle);
    return () => el.removeEventListener("toggle", onToggle);
  }, [onClose]);

  const confirm = () => {
    const target = targetRef.current;
    if (target) onDelete(target.id);
    setConfirming(false);
    onClose();
  };

  const label = targetRef.current;

  return (
    <>
      <div
        ref={ref}
        popover="auto"
        role="menu"
        aria-label="便签操作"
        className="fixed inset-auto z-[200] m-0 w-44 rounded-lg border border-hairline bg-canvas p-1 shadow-lg"
        style={{ left: 0, top: 0 }}
      >
        <button
          role="menuitem"
          onClick={() => {
            suppressClose.current = true;
            ref.current?.hidePopover();
            setConfirming(true);
            setTimeout(() => { suppressClose.current = false; }, 0);
          }}
          className="block w-full rounded-md px-3 py-2 text-left text-[13px] text-red hover:bg-red/5 transition-colors"
        >
          删除{menu && menu.childCount > 0 ? `（含 ${menu.childCount} 条子便签）` : ""}
        </button>
      </div>
      <ConfirmDialog
        open={confirming}
        title="删除便签"
        message={`确定删除「${label?.title || "未命名"}」${label && label.childCount > 0 ? `及其 ${label.childCount} 条子便签` : ""}？删除后不可恢复。`}
        onConfirm={confirm}
        onCancel={() => { setConfirming(false); onClose(); }}
      />
    </>
  );
}
