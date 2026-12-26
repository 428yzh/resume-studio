import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuthStore } from "@core/stores/authStore";
import LoadingDots from "@web/components/LoadingDots";

/** 重置密码：token 在邮件链接里，成功后所有会话已失效，去重新登录 */
export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const resetPassword = useAuthStore((s) => s.resetPassword);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (password !== confirm) {
      setError("两次输入的密码不一致");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-bold text-ink text-center mb-1">
          职树
        </h1>
        <p className="text-[10px] font-semibold uppercase tracking-[.22em] text-muted text-center mb-5">Sprout</p>
        <p className="text-sm text-muted text-center mb-6">设置新密码</p>

        {done ? (
          <div className="bg-canvas rounded-xl border border-hairline p-6 text-center space-y-4">
            <p className="text-sm text-green">密码已重置。</p>
            <Link to="/login" className="inline-block text-sm text-blue hover:underline">
              去登录
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="bg-canvas rounded-xl border border-hairline p-6 space-y-4">
            {!token && <p className="text-sm text-red-600">链接缺少 token，请重新申请。</p>}

            <label className="block text-sm">
              <span className="text-slate">新密码</span>
              <input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full bg-canvas border border-hairline rounded-lg px-3 py-2 text-ink"
              />
              <span className="text-xs text-muted">至少 8 位</span>
            </label>

            <label className="block text-sm">
              <span className="text-slate">确认新密码</span>
              <input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="mt-1 w-full bg-canvas border border-hairline rounded-lg px-3 py-2 text-ink"
              />
            </label>

            {error && <p className="text-sm text-red-600">{error}</p>}

            <button
              type="submit"
              disabled={busy || !token}
              className="w-full bg-blue text-white rounded-full px-5 py-2 font-semibold text-sm disabled:opacity-60"
            >
              {busy ? <LoadingDots label="" className="justify-center" /> : "重置密码"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
