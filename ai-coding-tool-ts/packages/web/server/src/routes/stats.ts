import { Router } from "express";
import { getSessionManager } from "@ai-tool/core";
import { logger } from "../logger.js";

/**
 * 用量统计路由（P0 / §10.7）。
 *
 * GET /api/stats?sessionId= — 聚合 token / 成本消耗。
 *   - 带 sessionId：返回该会话按模型（model）的明细行；
 *   - 不带：返回全部会话明细行（前端/外部可按需再聚合）。
 *
 * 数据来自 SessionManager.usage_stats 表（由 AgentService 在 cost_update 事件时增量写入）。
 */
export const statsRouter: Router = Router();
const sessionManager = getSessionManager();

statsRouter.get("/stats", (req, res) => {
  const sessionId = req.query.sessionId as string | undefined;
  try {
    const rows = sessionManager.getUsageStats(sessionId);
    res.json({
      rows: rows.map((r) => ({
        sessionId: r.sessionId,
        model: r.model,
        promptTokens: r.promptTokens,
        completionTokens: r.completionTokens,
        totalTokens: r.totalTokens,
        costUsd: r.costUsd,
        updatedAt: r.updatedAt,
      })),
    });
  } catch (err) {
    logger.error("stats", "查询用量统计失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
