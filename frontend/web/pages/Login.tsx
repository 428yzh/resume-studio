import { useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Sparkle } from "@phosphor-icons/react";
import { useAuthStore } from "@core/stores/authStore";
import LoadingDots from "@web/components/LoadingDots";
import SproutMark from "@web/components/SproutMark";

/** 首页 / 登录（邀请码制）。登录成功回被拦截的页面，默认 /resumes。
 *  样式走朴素 SaaS：白底 + 一点蓝，不做品牌海报。 */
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
  const formRef = useRef<HTMLDivElement>(null);

  const isRegister = mode === "register";
  const toForm = (m: "login" | "register") => {
    setMode(m);
    setError("");
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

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

  const FEATURES = [
    { k: "简历", v: "区块化编辑，导出 PDF / Word" },
    { k: "JD 分析", v: "拆职责和技术栈，生成技能图谱" },
    { k: "费曼验证", v: "讲一遍，卡在哪儿会记下来" },
    { k: "面试题库", v: "按难度分组，答案可遮挡" },
  ];

  return (
    <div className="min-h-screen bg-canvas">
      <header className="sticky top-0 z-20 border-b border-hairline bg-canvas/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1120px] items-center justify-between px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <SproutMark className="h-7 w-7 text-blue" />
            <span className="leading-none">
              <span className="block text-[18px] font-semibold text-ink">职树</span>
              <span className="mt-1 block text-[9px] font-semibold uppercase tracking-[.26em] text-muted">Sprout</span>
            </span>
          </Link>
          <div className="flex items-center gap-4">
            <Link to="/resumes" className="hidden text-[13px] text-slate hover:text-ink sm:block">
              先看看示例
            </Link>
            <button onClick={() => toForm("login")} className="text-[13px] text-slate hover:text-ink">
              登录
            </button>
            <button
              onClick={() => toForm("register")}
              className="rounded-full bg-blue px-5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-blue/90"
            >
              免费注册
            </button>
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[380px] bg-[radial-gradient(60%_100%_at_50%_0%,#eef3ff_0%,rgba(238,243,255,0)_72%)]" />

        <div className="relative mx-auto grid max-w-[1120px] items-center gap-14 px-6 pb-24 pt-14 sm:pt-16 lg:min-h-[calc(100vh-4rem)] lg:grid-cols-[1.15fr_.85fr] lg:gap-14 lg:py-16">
          <div className="text-left">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas px-3.5 py-1.5 text-[12px] text-slate">
              <Sparkle size={13} className="text-blue" />
              AI 求职工作台
            </span>

            <h1 className="mt-6 text-[clamp(21px,2.7vw,34px)] font-black leading-[1.35] tracking-[-.02em] text-ink">
              写简历、拆 JD、补技能、刷面试题，
              <br />
              <span className="relative inline-block whitespace-nowrap text-blue">
                一个页面走完
                <svg viewBox="0 0 200 8" preserveAspectRatio="none" className="absolute -bottom-1 left-0 h-[8px] w-full" aria-hidden>
                  <path d="M1 5.6C40 2 70 2.4 100 4.2c30 1.8 62 2 99-1.6" stroke="#f5a524" strokeWidth="3" fill="none" strokeLinecap="round" />
                </svg>
              </span>
            </h1>

            <p className="mt-6 max-w-[520px] text-[14.5px] leading-[1.9] text-slate">
              把一份岗位描述贴进来，自动拆出职责和技术栈，生成技能图谱和按小块排的学习计划。
              学完对着房间讲一遍，卡住的地方能跳回章节补。最后刷面试题、改简历。
            </p>

            <div className="mt-9 grid max-w-[520px] gap-3 sm:grid-cols-2">
              {FEATURES.map((f) => (
                <div key={f.k} className="rounded-xl border border-hairline bg-canvas px-4 py-4">
                  <div className="text-[12px] text-muted">{f.k}</div>
                  <div className="mt-1.5 text-[13px] leading-[1.6] text-ink">{f.v}</div>
                </div>
              ))}
            </div>
          </div>

          {/* ── 表单卡片 ── */}
          <div
            ref={formRef}
            className="w-full max-w-[420px] rounded-2xl border border-hairline bg-canvas p-7 text-left lg:justify-self-end"
          >
            <h2 className="text-[19px] font-semibold text-ink">{isRegister ? "注册" : "登录"}</h2>
            <p className="mt-1 text-[12.5px] text-muted">
              {isRegister ? "填邀请码，数据存在你自己的账号里。" : "继续管理简历、技能和面试题库。"}
            </p>

            <div className="mt-5 inline-flex rounded-full bg-surface p-1">
              {(["login", "register"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => { setMode(m); setError(""); }}
                  className={`rounded-full px-4 py-1.5 text-[12.5px] transition-colors ${
                    mode === m ? "bg-canvas font-semibold text-ink shadow-sm" : "text-slate hover:text-ink"
                  }`}
                >
                  {m === "login" ? "登录" : "注册"}
                </button>
              ))}
            </div>

            <form onSubmit={submit} className="mt-5 space-y-4">
              <label className="block text-[13px]">
                <span className="text-slate">邮箱</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2.5 text-ink outline-none focus:border-blue"
                />
              </label>

              <label className="block text-[13px]">
                <span className="text-slate">密码</span>
                <input
                  type="password"
                  required
                  minLength={isRegister ? 8 : 1}
                  autoComplete={isRegister ? "new-password" : "current-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2.5 text-ink outline-none focus:border-blue"
                />
                {isRegister && <span className="mt-1 block text-[11px] text-muted">至少 8 位</span>}
              </label>

              {isRegister && (
                <label className="block text-[13px]">
                  <span className="text-slate">邀请码</span>
                  <input
                    required
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2.5 text-ink outline-none focus:border-blue"
                  />
                </label>
              )}

              {error && <p className="text-[12.5px] text-red">{error}</p>}

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-full bg-blue px-5 py-2.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-blue/90 disabled:opacity-60"
              >
                {busy ? <LoadingDots label="" className="justify-center" /> : isRegister ? "创建账号" : "登录"}
              </button>
            </form>

            <div className="mt-5 flex items-center justify-between text-[12.5px]">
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
                    有邀请码？注册
                  </button>
                  <Link to="/forgot-password" className="text-muted hover:text-blue hover:underline">
                    忘记密码？
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
