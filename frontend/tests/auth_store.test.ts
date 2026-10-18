import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../core/api/client", () => {
  class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }
  return {
    ApiError,
    api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  };
});

import { useAuthStore } from "../core/stores/authStore";
import { api, ApiError } from "../core/api/client";

const USER = { id: 7, email: "owner@example.com", email_verified: false };

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: null, loading: false, initialized: false });
});

describe("TC-STORE-AUTH-001: fetchMe", () => {
  it("成功：写入 user 并置 initialized", async () => {
    (api.get as ReturnType<typeof vi.fn>).mockResolvedValue(USER);
    await useAuthStore.getState().fetchMe();
    expect(api.get).toHaveBeenCalledWith("/api/auth/me");
    expect(useAuthStore.getState().user).toEqual(USER);
    expect(useAuthStore.getState().initialized).toBe(true);
  });

  it("401：user 为 null 且 initialized=true（不反复重试）", async () => {
    (api.get as ReturnType<typeof vi.fn>).mockRejectedValue(new ApiError("未登录", 401));
    await useAuthStore.getState().fetchMe();
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().initialized).toBe(true);
  });

  it("并发调用只发一次请求（StrictMode 双跑）", async () => {
    let resolve!: (v: unknown) => void;
    (api.get as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((r) => { resolve = r; })
    );
    const store = useAuthStore.getState();
    const p1 = store.fetchMe();
    const p2 = store.fetchMe();
    resolve(USER);
    await Promise.all([p1, p2]);
    expect(api.get).toHaveBeenCalledTimes(1);
  });
});

describe("TC-STORE-AUTH-002: 登录 / 注册", () => {
  it("login 成功后写入 user", async () => {
    (api.post as ReturnType<typeof vi.fn>).mockResolvedValue(USER);
    await useAuthStore.getState().login("owner@example.com", "secret123");
    expect(api.post).toHaveBeenCalledWith("/api/auth/login", {
      email: "owner@example.com", password: "secret123",
    });
    expect(useAuthStore.getState().user).toEqual(USER);
  });

  it("register 带上 invite_code", async () => {
    (api.post as ReturnType<typeof vi.fn>).mockResolvedValue(USER);
    await useAuthStore.getState().register("a@b.com", "secret123", "invite-x");
    expect(api.post).toHaveBeenCalledWith("/api/auth/register", {
      email: "a@b.com", password: "secret123", invite_code: "invite-x",
    });
    expect(useAuthStore.getState().user).toEqual(USER);
  });
});

describe("TC-STORE-AUTH-003: 登出", () => {
  it("调 logout 端点并清空 user（失败也清）", async () => {
    useAuthStore.setState({ user: USER });
    (api.post as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("network"));

    await useAuthStore.getState().logout();

    expect(api.post).toHaveBeenCalledWith("/api/auth/logout");
    expect(useAuthStore.getState().user).toBeNull();
  });
});

describe("TC-STORE-AUTH-004: 邮箱验证 / 找回密码", () => {
  it("verifyEmail 成功后本地标记已验证", async () => {
    useAuthStore.setState({ user: USER });
    (api.post as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    await useAuthStore.getState().verifyEmail("token-1234567890");
    expect(api.post).toHaveBeenCalledWith("/api/auth/verify-email", { token: "token-1234567890" });
    expect(useAuthStore.getState().user?.email_verified).toBe(true);
  });

  it("forgotPassword 返回服务端的通用文案", async () => {
    (api.post as ReturnType<typeof vi.fn>).mockResolvedValue({ message: "如果该邮箱已注册…" });
    await expect(useAuthStore.getState().forgotPassword("a@b.com"))
      .resolves.toBe("如果该邮箱已注册…");
    expect(api.post).toHaveBeenCalledWith("/api/auth/forgot-password", { email: "a@b.com" });
  });

  it("resetPassword 发 token + 新密码", async () => {
    (api.post as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    await useAuthStore.getState().resetPassword("token-1234567890", "new-password");
    expect(api.post).toHaveBeenCalledWith("/api/auth/reset-password", {
      token: "token-1234567890", password: "new-password",
    });
  });
});
