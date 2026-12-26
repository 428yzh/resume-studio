import { useEffect, useState } from "react";
import { useAuthStore } from "@core/stores/authStore";
import { X } from "@phosphor-icons/react";

/** CDK 兑换码：兑换成功即解锁 VIP，按钮状态直接刷新。 */
export default function RedeemDialog({
  open, onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const redeem = useAuthStore((s) => s.redeem);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCode("");
    setError("");
    setDone(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const submit = async () => {
    const value = code.trim();
    if (!value || busy) return;
    setBusy(true);
    setError("");
    try {
      await redeem(value);
      setDone(true);
    } catch (e) {
      setError((e as Error).message || "兑换失败，请检查兑换码");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="兑换码"
        onClick={(e) => e.stopPropagation()}
        className="w-[min(420px,100%)] overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5">
          <div className="text-[13px] font-semibold text-ink">输入兑换码</div>
          <button
            onClick={onClose}
            title="关闭（Esc）"
            className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-surface hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>
        <div className="px-5 py-4">
          {done ? (
            <div className="py-3 text-center">
              <p className="text-[14px] font-semibold text-green">已解锁 VIP</p>
              <p className="mt-1.5 text-[12px] text-muted">全部额度已放开，可以继续使用了。</p>
              <button
                onClick={onClose}
                className="mt-4 rounded-full bg-blue px-4 py-1.5 text-[12.5px] font-semibold text-white hover:bg-blue/90"
              >
                知道了
              </button>
            </div>
          ) : (
            <>
              <p className="mb-3 text-[12px] leading-6 text-slate">
                体验版有额度限制；输入 CDK 兑换码后解锁全部功能。
              </p>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => { if (e.key === "Enter") void submit(); }}
                autoFocus
                placeholder="RESUME-XXXX-XXXX"
                className="w-full rounded-md border border-hairline bg-canvas px-3 py-2.5 font-mono text-[13px] tracking-wider text-ink outline-none placeholder:text-muted focus:border-blue/50"
              />
              {error && <p className="mt-2 text-[11.5px] text-red">{error}</p>}
              <button
                onClick={() => void submit()}
                disabled={busy || !code.trim()}
                className="mt-3 w-full rounded-full bg-blue px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-blue/90 disabled:opacity-40"
              >
                {busy ? "兑换中…" : "解锁全部功能"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
