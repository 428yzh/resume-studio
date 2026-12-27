import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import {
  FileText, ClipboardText, ListChecks, GraduationCap, SquaresFour, CalendarCheck, CaretDown,
  CaretDoubleLeft, CaretDoubleRight, BookmarkSimple,
} from "@phosphor-icons/react";
import AppTour from "@web/components/AppTour";
import ElapsedTime from "@web/components/ElapsedTime";
import RedeemDialog from "@web/components/RedeemDialog";
import SproutMark from "@web/components/SproutMark";
import { useAuthStore } from "@core/stores/authStore";
import { useSkillStore } from "@core/stores/skillStore";
import { useStudySession } from "@web/hooks/useStudySession";
import { scopeForRoute } from "@core/services/studySession";

// tour = 首访导览的锚点（core/services/onboarding.ts 按名字引用，改这里要同步）
// group = 侧栏分组（设计 2026-10-27 v2：工作区 / 学习区）
const navItems = [
  { to: "/resumes", label: "简历管理", tour: "nav-resumes", Icon: FileText, group: "工作区" },
  { to: "/jd", label: "JD 分析", tour: "nav-jd", Icon: ClipboardText, group: "工作区" },
  { to: "/quiz", label: "面试题库", tour: "nav-quiz", Icon: ListChecks, group: "学习区" },
  // 模拟面试入口暂时隐藏（路由保留）；这个位置先给还在内测的费曼学习
  { to: "/feynman", label: "费曼学习（内测）", Icon: GraduationCap, group: "学习区" },
  { to: "/skills", label: "技能库", tour: "nav-skills", Icon: SquaresFour, group: "学习区" },
  { to: "/favorites", label: "问一问收藏", Icon: BookmarkSimple, group: "学习区" },
  { to: "/study", label: "学习记录", Icon: CalendarCheck, group: "学习区" },
];

const NAV_GROUPS = ["工作区", "学习区"];

interface UserMenuProps {
  email: string;
  plan?: string;
  isOwner?: boolean;
  collapsed: boolean;
  onRedeem: () => void;
  onLogout: () => void;
}

/** 左下角用户中心：点开弹出菜单，点击菜单外空白 / Esc 关闭 */
export function UserMenu({ email, plan, isOwner, collapsed, onRedeem, onLogout }: UserMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="用户中心"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full cursor-pointer items-center rounded-md py-1 hover:bg-[#efefef] ${
          collapsed ? "justify-center px-0" : "gap-[9px] px-1"
        }`}
      >
        <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-[#e8e8e8] text-[11px] font-semibold text-charcoal">
          {email[0]?.toUpperCase()}
        </span>
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 truncate text-left text-[12.5px] text-muted">{email}</span>
            <CaretDown size={11} className="shrink-0 text-muted" />
          </>
        )}
      </button>
      {open && (
        <div
          role="menu"
          className={`absolute bottom-full mb-1 rounded-lg border border-hairline bg-canvas py-1 shadow-dropdown ${
            collapsed ? "left-full ml-2 w-56" : "left-0 w-full"
          }`}
        >
          <div className="px-3 pb-1 pt-0.5 text-[10.5px] text-muted">
            当前：{plan === "vip" ? "VIP · 全部功能" : "体验版"}
          </div>
          {isOwner && (
            <Link
              to="/admin"
              onClick={() => setOpen(false)}
              className="block w-full px-3 py-1.5 text-left text-xs text-charcoal hover:bg-surface hover:text-ink"
            >
              管理后台
            </Link>
          )}
          {plan !== "vip" && (
            <button
              onClick={() => {
                setOpen(false);
                onRedeem();
              }}
              className="w-full px-3 py-1.5 text-left text-xs text-blue hover:bg-surface"
            >
              输入兑换码
            </button>
          )}
          <button
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            className="w-full px-3 py-1.5 text-left text-xs text-charcoal hover:bg-surface hover:text-ink"
          >
            退出登录
          </button>
        </div>
      )}
    </div>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const user = useAuthStore((s) => s.user);
  // 学习计时：按当前工作区板块会话计时（游客不计，心跳 401 会被踢出）
  useStudySession(user ? scopeForRoute(pathname) : null, pathname);
  const logout = useAuthStore((s) => s.logout);
  const resendVerification = useAuthStore((s) => s.resendVerification);
  // 后台分析任务：侧栏蓝点 + 任务条（计时锚在 store，切页不丢）
  const analyzingSince = useSkillStore((s) => s.jdAnalyzeStartedAt);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [redeemOpen, setRedeemOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("sidebar_collapsed") === "1");
  const toggleSidebar = () => {
    setCollapsed((v) => {
      localStorage.setItem("sidebar_collapsed", v ? "0" : "1");
      return !v;
    });
  };
  /** 选完导航项后收回图标栏：让内容区拿回宽度，想展开再点侧栏按钮 */
  const collapseSidebar = () => {
    setCollapsed((v) => {
      if (!v) localStorage.setItem("sidebar_collapsed", "1");
      return true;
    });
  };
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

  const isOn = (to: string) => pathname === to || pathname.startsWith(to + "/");

  return (
    <div className="flex h-screen overflow-hidden bg-canvas">
      {/* ── 全局壳：260px 侧边栏，可收成 76px 图标栏（<980px 收成顶部菜单） ─────────── */}
      <aside className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-hairline bg-surface pb-3.5 pt-4 transition-[width,padding] duration-200 min-[980px]:flex ${
        collapsed ? "w-[76px] px-2" : "w-[260px] px-3"
      }`}>
        <div className={`flex pb-[18px] ${collapsed ? "flex-col items-center gap-2" : "items-center gap-2.5 px-1.5"}`}>
          <div className="grid h-[34px] w-[34px] shrink-0 place-items-center text-ink"><SproutMark className="h-[24px] w-[24px]" /></div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="text-[18px] font-semibold leading-tight text-ink">职树</div>
              <div className="mt-[2px] text-[9.5px] font-semibold uppercase tracking-[.24em] text-muted">Sprout</div>
            </div>
          )}
          <button
            onClick={toggleSidebar}
            title={collapsed ? "展开侧栏" : "收起侧栏"}
            aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
            className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-[#efefef] hover:text-ink ${collapsed ? "" : "ml-auto"}`}
          >
            {collapsed ? <CaretDoubleRight size={17} /> : <CaretDoubleLeft size={17} />}
          </button>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto">
          {NAV_GROUPS.map((group) => (
            <div key={group} className="mb-1">
              {!collapsed && (
                <div className="px-[9px] pb-[5px] pt-2.5 text-[11px] font-medium tracking-[.04em] text-muted">{group}</div>
              )}
              {navItems.filter((item) => item.group === group).map(({ to, label, tour, Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  data-tour={tour}
                  onClick={collapseSidebar}
                  title={collapsed ? label : undefined}
                  className={`relative mb-1 flex h-[40px] items-center rounded-[9px] border transition-colors ${
                    collapsed ? "justify-center px-0" : "gap-2.5 px-2.5"
                  } ${
                    isOn(to)
                      ? "border-hairline bg-canvas font-medium text-ink shadow-raised"
                      : "border-transparent text-charcoal hover:bg-[#efefef] hover:text-ink"
                  }`}
                >
                  <Icon size={19} className={`shrink-0 ${isOn(to) ? "opacity-100" : "opacity-80"}`} />
                  {!collapsed && <span className="truncate text-[15px]">{label}</span>}
                  {to === "/jd" && analyzingSince && (
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full bg-blue animate-pulse ${collapsed ? "absolute right-2 top-2" : "ml-auto"}`} />
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        {analyzingSince && !collapsed && (
          <div className="mx-1 mb-2 flex items-center gap-2 rounded-md bg-[#efefef] px-2 py-1.5 text-[11.5px] text-charcoal">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-blue animate-pulse" />
            <span className="shrink-0">正在分析</span>
            <span className="ml-auto truncate text-muted">
              <ElapsedTime startedAt={analyzingSince} prefix="" />
            </span>
          </div>
        )}

        <div className={`border-t border-hairline pb-1.5 pt-3 ${collapsed ? "px-0" : "px-2"}`}>
          {user ? (
            <UserMenu
              email={user.email}
              plan={user.plan}
              isOwner={user.is_owner}
              collapsed={collapsed}
              onRedeem={() => setRedeemOpen(true)}
              onLogout={logout}
            />
          ) : (
            <Link
              to="/login"
              className={`block rounded-md bg-blue py-1.5 text-center text-xs font-semibold text-white hover:bg-blue/90 ${collapsed ? "px-0" : "px-3"}`}
            >
              {collapsed ? "登录" : "登录 / 注册"}
            </Link>
          )}
        </div>
      </aside>

      <div className="min-w-0 flex-1 min-h-0 flex flex-col">
        {/* 移动端（<980px）：侧栏收成顶部菜单，第二轮再换抽屉 */}
        <header className="sticky top-0 z-40 border-b border-hairline bg-surface min-[980px]:hidden">
          <div className="flex h-12 items-center justify-between px-4">
            <span className="flex items-center gap-1.5 text-sm font-semibold text-ink">
              <SproutMark className="h-[18px] w-[18px]" />职树
            </span>
            <div className="flex items-center gap-3">
              {user ? (
                <button onClick={logout} className="text-xs text-charcoal hover:text-ink">退出登录</button>
              ) : (
                <Link to="/login" className="text-xs font-medium text-blue">登录 / 注册</Link>
              )}
              <button
                onClick={() => setMobileMenu((v) => !v)}
                aria-expanded={mobileMenu}
                className="rounded-md border border-hairline px-2.5 py-1 text-xs text-charcoal"
              >
                菜单
              </button>
            </div>
          </div>
          {mobileMenu && (
            <nav className="border-t border-hairline bg-canvas px-2 py-1.5">
              {navItems.map(({ to, label, tour }) => (
                <NavLink
                  key={to}
                  to={to}
                  data-tour={tour}
                  onClick={() => setMobileMenu(false)}
                  className={`block rounded-md px-2 py-2 text-[13.5px] ${
                    isOn(to) ? "bg-[#e8e8e8] font-medium text-ink" : "text-charcoal hover:bg-[#efefef]"
                  }`}
                >
                  {label}
                </NavLink>
              ))}
            </nav>
          )}
        </header>

        {/* 游客横幅：说明现在看到的是示例，不挡浏览 */}
        {!user && (
          <div className="border-b border-hairline bg-blue-light/40">
            <div className="mx-auto flex max-w-7xl items-center gap-3 px-6 py-2 text-xs">
              <span className="shrink-0 font-medium text-blue">示例数据</span>
              <span className="flex-1 truncate text-charcoal">
                当前展示一份示例简历、JD 分析与技能库；登录后即可使用全部功能，数据保存在你自己的账号下。
              </span>
            </div>
          </div>
        )}

        {/* 邮箱未验证横幅：邀请码阶段不挡使用，只提示找回密码不可靠 */}
        {user && !user.email_verified && (
          <div className="border-b border-hairline bg-amber/10">
            <div className="mx-auto flex max-w-7xl items-center gap-3 px-6 py-2 text-xs">
              <span className="shrink-0 font-medium text-amber">邮箱未验证</span>
              <span className="flex-1 truncate text-charcoal">验证后忘记密码才能收到重置链接（不影响当前使用）。</span>
              {resend.state === "sent" ? (
                <span className="shrink-0 text-green">验证邮件已发送</span>
              ) : (
                <button
                  onClick={handleResend}
                  disabled={resend.state === "sending"}
                  className="shrink-0 rounded-md border border-hairline px-2.5 py-1 font-medium text-charcoal hover:text-ink disabled:opacity-50"
                >
                  {resend.state === "sending" ? "发送中…" : "重发验证邮件"}
                </button>
              )}
              {resend.state === "error" && (
                <span className="max-w-[260px] shrink-0 truncate text-red" title={resend.message}>
                  {resend.message}
                </span>
              )}
            </div>
          </div>
        )}

        <main className="mx-auto w-full max-w-7xl flex-1 min-h-0 overflow-y-auto px-6 py-6">{children}</main>
      </div>

      <AppTour tourId="welcome" when={pathname === "/resumes"} />
      <RedeemDialog open={redeemOpen} onClose={() => setRedeemOpen(false)} />
    </div>
  );
}
