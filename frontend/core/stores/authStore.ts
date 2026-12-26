import { create } from "zustand";
import { api, ApiError } from "@core/api/client";

export interface AuthUser {
  id: number;
  email: string;
  /** trial = 体验版（有额度）；vip = 兑换码解锁全部功能。老响应可能没有这个字段 */
  plan?: "trial" | "vip" | string;
  /** 邮箱验证状态。邀请码阶段不挡登录，只影响横幅提示和找回密码的可靠性 */
  email_verified: boolean;
  /** 站主（OWNER_USER_ID）：显示管理后台入口 */
  is_owner?: boolean;
  created_at?: string | null;
}

interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  initialized: boolean;

  /** 页面启动时探一次会话；StrictMode 双跑 / 多次挂载只发一次 */
  fetchMe: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, inviteCode: string) => Promise<void>;
  logout: () => Promise<void>;
  clear: () => void;
  verifyEmail: (token: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  redeem: (code: string) => Promise<void>;
  forgotPassword: (email: string) => Promise<string>;
  resetPassword: (token: string, password: string) => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  loading: false,
  initialized: false,

  fetchMe: async () => {
    if (get().initialized || get().loading) return;
    set({ loading: true });
    try {
      const user = await api.get<AuthUser>("/api/auth/me");
      set({ user });
    } catch (e) {
      // 401 是常态（未登录），不当错误展示
      if (!(e instanceof ApiError && e.status === 401)) {
        console.warn("获取登录状态失败", e);
      }
      set({ user: null });
    } finally {
      set({ loading: false, initialized: true });
    }
  },

  login: async (email, password) => {
    const user = await api.post<AuthUser>("/api/auth/login", { email, password });
    set({ user, initialized: true });
  },

  register: async (email, password, inviteCode) => {
    const user = await api.post<AuthUser>("/api/auth/register", {
      email, password, invite_code: inviteCode,
    });
    set({ user, initialized: true });
  },

  logout: async () => {
    try {
      await api.post("/api/auth/logout");
    } catch {
      // 会话已失效也照样登出
    } finally {
      set({ user: null });
      // 整页刷新是重置 7 个内存 store 的最小正确做法
      window.location.assign("/login");
    }
  },

  clear: () => set({ user: null }),

  verifyEmail: async (token) => {
    await api.post("/api/auth/verify-email", { token });
    set((s) => (s.user ? { user: { ...s.user, email_verified: true } } : {}));
  },

  resendVerification: async () => {
    await api.post("/api/auth/resend-verification");
  },

  redeem: async (code) => {
    const user = await api.post<AuthUser>("/api/auth/redeem", { code });
    set({ user });
  },

  forgotPassword: async (email) => {
    const data = await api.post<{ message: string }>("/api/auth/forgot-password", { email });
    return data.message;
  },

  resetPassword: async (token, password) => {
    await api.post("/api/auth/reset-password", { token, password });
  },
}));
