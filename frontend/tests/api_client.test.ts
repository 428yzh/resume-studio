import { describe, it, expect, vi } from "vitest";
import { api } from "../core/api/client";

describe("TC-API-001: GET request", () => {
  it("should make GET request and return data", async () => {
    const mockData = [{ id: 1, title: "test" }];
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockData),
    });

    const result = await api.get("/api/resumes");
    expect(result).toEqual(mockData);
    expect(fetch).toHaveBeenCalledWith("/api/resumes", expect.objectContaining({ method: "GET" }));
  });
});

describe("TC-API-002: POST request", () => {
  it("should make POST request with JSON body", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 1 }),
    });

    const result = await api.post("/api/resumes", { title: "test" });
    expect(result).toEqual({ id: 1 });
    expect(fetch).toHaveBeenCalledWith(
      "/api/resumes",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "test" }),
      })
    );
  });
});

describe("TC-API-003: Error response", () => {
  it("should throw on non-ok response", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      text: () => Promise.resolve(JSON.stringify({ detail: "Not found" })),
    });

    await expect(api.get("/api/resumes/999")).rejects.toThrow("Not found");
  });

  it("empty error body falls back to HTTP status", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      text: () => Promise.resolve(""),
    });

    await expect(api.get("/api/resumes")).rejects.toThrow("HTTP 502");
  });
});

describe("TC-API-004: 401 handling", () => {
  it("business 401 throws ApiError and dispatches auth event", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: () => Promise.resolve(JSON.stringify({ detail: "未登录或会话已过期" })),
    });
    const listener = vi.fn();
    window.addEventListener("auth:unauthorized", listener);

    await expect(api.get("/api/resumes")).rejects.toMatchObject({ status: 401 });
    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener("auth:unauthorized", listener);
  });

  it("auth endpoint 401 (wrong password) does not dispatch event", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: () => Promise.resolve(JSON.stringify({ detail: "邮箱或密码错误" })),
    });
    const listener = vi.fn();
    window.addEventListener("auth:unauthorized", listener);

    await expect(api.post("/api/auth/login", { email: "a", password: "b" }))
      .rejects.toThrow("邮箱或密码错误");
    expect(listener).not.toHaveBeenCalled();
    window.removeEventListener("auth:unauthorized", listener);
  });
});
