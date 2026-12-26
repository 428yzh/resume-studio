import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useAuthStore } from "@core/stores/authStore";
import LoadingDots from "@web/components/LoadingDots";

/** 找回密码：无论邮箱是否注册都显示同一句（防枚举） */
export default function ForgotPassword() {
  const forgotPassword = useAuthStore((s) => s.forgotPassword);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setMessage(await forgotPassword(email.trim()));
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
        <p className="text-sm text-muted text-center mb-6">输入注册邮箱，收重置链接</p>

        <form onSubmit={submit} className="bg-canvas rounded-xl border border-hairline p-6 space-y-4">
          <label className="block text-sm">
            <span className="text-slate">邮箱</span>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full bg-canvas border border-hairline rounded-lg px-3 py-2 text-ink"
            />
          </label>

          {message && <p className="text-sm text-green">{message}</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={busy}
            className="w-full bg-blue text-white rounded-full px-5 py-2 font-semibold text-sm disabled:opacity-60"
          >
            {busy ? <LoadingDots label="" className="justify-center" /> : "发送重置链接"}
          </button>
          <p className="text-xs text-muted">链接 1 小时内有效，点开会退出其他设备上的登录。</p>
        </form>

        <Link to="/login" className="mt-4 block text-center text-sm text-blue hover:underline">
          返回登录
        </Link>
      </div>
    </div>
  );
}
