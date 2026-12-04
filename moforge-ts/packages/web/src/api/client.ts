/**
 * 前端 API 基础层 — 所有 HTTP 请求的底层封装。
 *
 * 统一基于相对路径 `/api` 前缀发起 fetch 调用，并对非 2xx 响应
 * 做统一错误处理（优先取后端返回的 error 字段，否则回退到 HTTP 状态码）。
 */
const BASE_URL = "/api";

import { getAuthHeaders } from "./auth";

/**
 * 发起一次 JSON 请求并解析响应体。
 *
 * 自动补充 `Content-Type: application/json` 头与可选的访问令牌头（F3，见 api/auth.ts）；
 * 当响应状态码非 2xx 时，尝试读取后端返回的错误体并抛出，便于上层按业务错误提示用户。
 *
 * @param path 接口路径（不含 `/api` 前缀），例如 `/config`
 * @param options 透传到 fetch 的其余选项（method、body、headers 等）
 * @returns 解析后的响应体，类型由调用方泛型 `T` 指定
 */
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { "Content-Type": "application/json", ...getAuthHeaders(), ...options.headers },
    ...options,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return res.json();
}

/**
 * 业务接口的轻量 REST 客户端，统一封装 GET/POST/PUT/DELETE 四种方法。
 */
export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "POST", body: JSON.stringify(body) }),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};
