import type { HttpClient } from "./types";

const BASE_URL = "";

/** 401 时由 main.tsx 监听 → 清登录态 + 跳 /login。裸 fetch 调用点用 notifyIfUnauthorized。 */
export const AUTH_UNAUTHORIZED_EVENT = "auth:unauthorized";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function notifyIfUnauthorized(res: Response): void {
  if (res.status === 401) {
    window.dispatchEvent(new CustomEvent(AUTH_UNAUTHORIZED_EVENT));
  }
}

/** 错误体可能是 JSON detail、纯文本、也可能是空的（204/网关错误） */
async function errorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  if (!text) return `HTTP ${res.status}`;
  try {
    const data = JSON.parse(text);
    return String(data?.detail || text);
  } catch {
    return text;
  }
}

class FetchHttpClient implements HttpClient {
  private async request<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined && !(body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
    }

    const res = await fetch(`${BASE_URL}${url}`, {
      method,
      headers,
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
      signal,
    });

    if (res.status === 204) return undefined as T;

    if (!res.ok) {
      const message = await errorMessage(res);
      // 登录/注册的 401 是「密码错」，不是会话过期，别把人踢去登录页
      if (res.status === 401 && !url.startsWith("/api/auth/")) {
        notifyIfUnauthorized(res);
      }
      throw new ApiError(message, res.status);
    }
    return (await res.json()) as T;
  }

  get<T>(url: string): Promise<T> {
    return this.request<T>("GET", url);
  }

  post<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    return this.request<T>("POST", url, body, signal);
  }

  put<T>(url: string, body?: unknown): Promise<T> {
    return this.request<T>("PUT", url, body);
  }

  del(url: string): Promise<void> {
    return this.request<void>("DELETE", url);
  }
}

export const api = new FetchHttpClient();
