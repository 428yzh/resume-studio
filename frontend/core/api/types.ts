/** HTTP 客户端接口 — 可替换适配器（fetch/axios） */
export interface HttpClient {
  get<T>(url: string): Promise<T>;
  /** signal 可选：AI 长请求要能取消（JD 分析的「取消分析」） */
  post<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T>;
  put<T>(url: string, body?: unknown): Promise<T>;
  del(url: string): Promise<void>;
}
