import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuthStore } from "@core/stores/authStore";
import LoadingDots from "@web/components/LoadingDots";

/** 登录 / 注册（邀请码制）。登录成功回被拦截的页面，默认 /resumes。 */
export default function Login() {
  const { login, register } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from || "/resumes";

  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const isRegister = mode === "register";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (isRegister) {
        await register(email.trim(), password, inviteCode.trim());
      } else {
        await login(email.trim(), password);
      }
      navigate(from, { replace: true });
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
          Resume<span className="text-blue"> Pro</span>
        </h1>
        <p className="text-sm text-muted text-center mb-6">
          {isRegister ? "输入邀请码创建账号" : "登录后继续管理你的简历"}
        </p>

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

          <label className="block text-sm">
            <span className="text-slate">密码</span>
            <input
              type="password"
              required
              minLength={isRegister ? 8 : 1}
              autoComplete={isRegister ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full bg-canvas border border-hairline rounded-lg px-3 py-2 text-ink"
            />
            {isRegister && <span className="text-xs text-muted">至少 8 位</span>}
          </label>

          {isRegister && (
            <label className="block text-sm">
              <span className="text-slate">邀请码</span>
              <input
                required
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                className="mt-1 w-full bg-canvas border border-hairline rounded-lg px-3 py-2 text-ink"
              />
            </label>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={busy}
            className="w-full bg-blue text-white rounded-full px-5 py-2 font-semibold text-sm disabled:opacity-60"
          >
            {busy ? <LoadingDots label="" className="justify-center" /> : isRegister ? "注册" : "登录"}
          </button>
        </form>

        <div className="mt-4 flex items-center justify-between text-sm">
          {isRegister ? (
            <button
              type="button"
              onClick={() => { setMode("login"); setError(""); }}
              className="text-blue hover:underline"
            >
              已有账号？去登录
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => { setMode("register"); setError(""); }}
                className="text-blue hover:underline"
              >
                有邀请码？注册新账号
              </button>
              <Link to="/forgot-password" className="text-muted hover:text-blue hover:underline">
                忘记密码？
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
