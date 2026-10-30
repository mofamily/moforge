/**
 * Auth。
 *
 * 导出符号：authRequired, tokenValid, authMiddleware, verifyWsToken。
 */
import type { Request, Response, NextFunction } from "express";
import type { IncomingMessage } from "http";
import { timingSafeEqual } from "node:crypto";
import { logger } from "./logger.js";

/**
 * 访问控制中间件（F3：全站无鉴权）。
 *
 * 设计原则：可选、默认关闭、本地优先。
 *
 * - 当未设置环境变量 `AUTH_TOKEN` 时，`authRequired = false`，所有请求直接放行
 *   （与历史行为一致，不破坏既有前端）。此时服务仅绑定 `127.0.0.1`（见 index.ts），
 *   外部不可达，凭证不出本机。
 * - 当设置了 `AUTH_TOKEN` 时，`authRequired = true`，所有 `/api` 请求（/api/health 除外）
 *   必须携带合法令牌：
 *    `Authorization: Bearer <token>` 头，或查询参数 `?token=<token>`（兼容 WebSocket 升级）。
 *   WebSocket 升级走同一套校验（见 {@link verifyWsToken}）。
 *
 * 这是「工业级最小闭环」：本地开发零配置；一旦需要跨机/多用户，设一个环境变量即开启
 * Bearer 鉴权，无需改业务代码。配套前端通过 `localStorage["ai-tool-auth-token"]` 注入令牌
 * （见 packages/web/src/api/auth.ts）。
 */
const AUTH_TOKEN = process.env.AUTH_TOKEN || "";
export const authRequired = AUTH_TOKEN.length > 0;

/** 从请求中提取令牌：优先 Authorization 头，其次查询参数（兼容 WS upgrade 的 URL）。 */
function extractToken(req: { headers: Record<string, any>; url?: string }): string | null {
  const authHeader = req.headers["authorization"];
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const t = url.searchParams.get("token");
    return t || null;
  } catch {
    return null;
  }
}

/**
 * P2-6：恒定时间比较令牌，避免时序侧信道泄露令牌前缀匹配情况。
 * 长度不一致直接判 false（不进入 timingSafeEqual，规避长度引发的异常）。
 */
function safeTokenEqual(t: string | null): boolean {
  if (!t) return false;
  const a = Buffer.from(t);
  const b = Buffer.from(AUTH_TOKEN);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** 供路由层（如 /api/config/secrets）显式校验：已配置令牌且本次请求携带合法令牌。 */
export function tokenValid(req: Request): boolean {
  const t = extractToken(req);
  return safeTokenEqual(t);
}

/** Express 中间件：未配置令牌直接放行；配置了则校验 Bearer/查询令牌。 */
export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  // 存活探针始终开放，便于健康检查/容器探活
  if (req.path === "/api/health") return next();
  if (!authRequired) return next();

  const t = extractToken(req);
  if (t && safeTokenEqual(t)) return next();

  logger.warn("auth", `拒绝未授权请求 ${req.method} ${req.path}`);
  res.status(401).json({ error: "未授权：缺少或无效的访问令牌（token）" });
}

/** WebSocket 升级校验：返回 true 表示允许连接。 */
export function verifyWsToken(req: IncomingMessage): boolean {
  if (!authRequired) return true;
  const t = extractToken(req);
  const ok = !!t && safeTokenEqual(t);
  if (!ok) logger.warn("auth", `拒绝未授权 WS 升级 ${req.url}`);
  return ok;
}
