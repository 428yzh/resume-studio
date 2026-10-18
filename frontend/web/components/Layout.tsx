import { useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import AppTour from "@web/components/AppTour";
import { useAuthStore } from "@core/stores/authStore";

// tour = 首访导览的锚点（core/services/onboarding.ts 按名字引用，改这里要同步）
const navItems = [
  { to: "/resumes", label: "简历管理", tour: "nav-resumes" },
  { to: "/jd", label: "JD 分析", tour: "nav-jd" },
  { to: "/quiz", label: "面试题库", tour: "nav-quiz" },
  { to: "/mock-interview", label: "模拟面试", tour: "nav-mock" },
  { to: "/skills", label: "技能库", tour: "nav-skills" },
];

export default function Layout({ children }: { children: ReactNode }) {
  // 「费曼复习」入口已挪进技能库页面。它仍是技能库下的功能，
  // 所以停在 /feynman 时让「技能库」保持高亮，否则整个导航会没有任何一项点亮。
  const { pathname } = useLocation();
  const feynmanOpen = pathname.startsWith("/feynman");
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const resendVerification = useAuthStore((s) => s.resendVerification);
  const [resend, setResend] = useState<{ state: "idle" | "sending" | "sent" | "error"; message?: string }>({ state: "idle" });

  const handleResend = async () => {
    setResend({ state: "sending" });
    try {
      await resendVerification();
      setResend({ state: "sent" });
    } catch (e) {
      setResend({ state: "error", message: (e as Error).message });
    }
  };

  return (
    <div className="min-h-screen bg-surface">
      {/* Top Navigation */}
      <header className="bg-canvas border-b border-hairline sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-8">
            <h1 className="text-lg font-bold text-ink tracking-tight">Resume<span className="text-blue"> Pro</span></h1>
            <nav className="flex items-center gap-1">
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  data-tour={item.tour}
                  className={({ isActive }) =>
                    `px-4 py-2 rounded-full text-sm font-medium transition-all active:scale-95 ${
                      isActive || (item.to === "/skills" && feynmanOpen)
                        ? "bg-blue text-white"
                        : "text-slate hover:text-ink hover:bg-surface"
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          {user && (
            <details className="relative">
              <summary className="list-none cursor-pointer text-sm text-slate hover:text-ink max-w-[180px] truncate">
                {user.email}
              </summary>
              <div className="absolute right-0 mt-2 bg-canvas border border-hairline rounded-lg shadow-sm py-1 w-32">
                <button
                  onClick={logout}
                  className="w-full text-left px-3 py-2 text-sm text-slate hover:bg-surface hover:text-ink"
                >
                  退出登录
                </button>
              </div>
            </details>
          )}
        </div>
      </header>

      {/* 邮箱未验证横幅：邀请码阶段不挡使用，只提示找回密码不可靠 */}
      {user && !user.email_verified && (
        <div className="bg-amber/10 border-b border-hairline">
          <div className="max-w-7xl mx-auto px-6 py-2 flex items-center gap-3 text-xs">
            <span className="font-semibold text-amber shrink-0">邮箱未验证</span>
            <span className="text-slate flex-1 truncate">验证后忘记密码才能收到重置链接（不影响当前使用）。</span>
            {resend.state === "sent" ? (
              <span className="text-green shrink-0">验证邮件已发送</span>
            ) : (
              <button
                onClick={handleResend}
                disabled={resend.state === "sending"}
                className="shrink-0 border border-hairline rounded-full px-3 py-1 font-medium text-slate hover:text-ink disabled:opacity-50"
              >
                {resend.state === "sending" ? "发送中…" : "重发验证邮件"}
              </button>
            )}
            {resend.state === "error" && (
              <span className="text-red-600 shrink-0 max-w-[260px] truncate" title={resend.message}>
                {resend.message}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Main content */}
      <main className="max-w-7xl mx-auto px-6 py-6">
        {children}
      </main>

      <AppTour tourId="welcome" when={pathname === "/resumes"} />
    </div>
  );
}
