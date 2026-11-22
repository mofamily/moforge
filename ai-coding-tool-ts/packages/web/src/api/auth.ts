/**
 * 前端访问令牌透传（配合服务端 auth.ts 的 AUTH_TOKEN 鉴权，F3）。
 *
 * 默认（服务端未启用 AUTH_TOKEN）下，localStorage 无令牌，两个函数均返回空，
 * 对所有现有请求与 WS 连接零影响（向后兼容）。
 *
 * 仅当服务端跨机/多用户部署并设置了 AUTH_TOKEN 时，用户需把同一令牌写入：
 *   localStorage["mofang-auth-token"]
 * 此后所有 fetch 自动带上 `Authorization: Bearer <token>`，WebSocket 连接自动附带 `?token=`。
 */

const AUTH_TOKEN_KEY = "mofang-auth-token";
/** 旧键（品牌改名前 #225）：读取时发现即迁移到新键 */
const LEGACY_AUTH_TOKEN_KEY = "ai-tool-auth-token";

/** 读取用户配置的访问令牌（出错时安全降级为空，即无令牌）。 */
function readToken(): string | null {
  try {
    const v = localStorage.getItem(AUTH_TOKEN_KEY);
    if (v !== null) return v;
    // 旧键迁移：品牌收口后首次读取时搬到新键（写新删旧，一次性）
    const legacy = localStorage.getItem(LEGACY_AUTH_TOKEN_KEY);
    if (legacy !== null) {
      localStorage.setItem(AUTH_TOKEN_KEY, legacy);
      localStorage.removeItem(LEGACY_AUTH_TOKEN_KEY);
      return legacy;
    }
    return null;
  } catch {
    return null;
  }
}

/** 注入到 fetch 请求头的鉴权头；无令牌返回空对象。 */
export function getAuthHeaders(): Record<string, string> {
  const t = readToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

/** 追加到 WebSocket URL 的鉴权查询串；无令牌返回空串。 */
export function getAuthQuery(): string {
  const t = readToken();
  return t ? `&token=${encodeURIComponent(t)}` : "";
}
