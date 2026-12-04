/**
 * Stats。
 *
 * 导出符号：statsRouter。
 */
import { Router } from "express";
import { getSessionManager } from "@moforge/core";
import { logger } from "../logger.js";
import { agentService } from "../services/agent-service.js";

/**
 * 用量统计路由（P0 / §10.7）。
 *
 * GET /api/stats?sessionId= — 聚合 token / 成本消耗（明细行，按模型）。
 *   - 带 sessionId：返回该会话按模型（model）的明细行；
 *   - 不带：返回全部会话明细行（前端/外部可按需再聚合）。
 *
 * 数据来自 SessionManager.usage_stats 表（由 AgentService 在 cost_update 事件时增量写入）。
 *
 * — 能力 C 层2：Token 统计聚合 —
 * GET /api/stats/token/session?sessionId= — 单会话 Token 统计（token/成本取自 usage_stats，轮次/调用次数取自 agent_trace）
 * GET /api/stats/token/total              — 跨所有会话 Token 统计
 *
 * — 能力 B：Agent 循环轨迹（#162 两层加载：组头聚合 + 展开懒取明细） —
 * GET /api/stats/trace/rounds?sessionId=&limit=  — 各轮组头聚合（不含 entry_json，一次返回全部轮）
 * GET /api/stats/trace/detail?sessionId=&roundId= | &day=&turn=  — 单轮轨迹明细
 * GET /api/stats/trace?sessionId=&kind=&limit=&offset= — 最近一页轨迹（#162 修正为「最新优先」，旧实现取的是最旧一页）
 *
 * — 能力 B-2：Agent 执行流（对话区「Agent 执行过程」可读时间线，落库 agent_activity 表） —
 * GET  /api/stats/activity?sessionId=        — 回放某会话全部执行流（{ streams: { [messageId]: segments[] } }）
 * POST /api/stats/activity                   — 落库某条消息的执行流（body: { sessionId, messageId, segments }）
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

// 能力 C 层2：单会话 Token 统计聚合
statsRouter.get("/token/session", (req, res) => {
  const sessionId = req.query.sessionId as string | undefined;
  if (!sessionId) {
    res.status(400).json({ error: "sessionId 必填" });
    return;
  }
  try {
    const stat = sessionManager.getSessionTokenStats(sessionId);
    res.json(stat);
  } catch (err) {
    logger.error("stats", "查询会话 Token 统计失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 能力 C 层2：跨所有会话 Token 统计聚合
statsRouter.get("/token/total", (_req, res) => {
  try {
    const stat = sessionManager.getTotalTokenStats();
    res.json(stat);
  } catch (err) {
    logger.error("stats", "查询全局 Token 统计失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 能力 B：Agent 循环轨迹分页查询
// #162 两层加载 · 第一层：各轮组头聚合（只回统计，不含 entry_json，体积 KB 级）
statsRouter.get("/trace/rounds", (req, res) => {
  const sessionId = req.query.sessionId as string | undefined;
  if (!sessionId) {
    res.status(400).json({ error: "sessionId 必填" });
    return;
  }
  const limit = Math.min(Number(req.query.limit) || 500, 2000);
  try {
    const rounds = sessionManager.getTraceRounds(sessionId, limit);
    res.json({ sessionId, count: rounds.length, rounds });
  } catch (err) {
    logger.error("stats", "查询轨迹组头失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// #162 两层加载 · 第二层：展开某轮时才拉该轮明细（有 roundId 精确取，老数据回退 day+turn）
statsRouter.get("/trace/detail", (req, res) => {
  const sessionId = req.query.sessionId as string | undefined;
  const roundId = req.query.roundId as string | undefined;
  const day = req.query.day as string | undefined;
  const turn = req.query.turn !== undefined ? Number(req.query.turn) : undefined;
  if (!sessionId) {
    res.status(400).json({ error: "sessionId 必填" });
    return;
  }
  if (!roundId && !(day && Number.isFinite(turn))) {
    res.status(400).json({ error: "roundId 必填（老数据可改用 day + turn）" });
    return;
  }
  try {
    const entries = sessionManager.getTraceDetail(sessionId, { roundId, day, turn });
    res.json({ sessionId, roundId: roundId ?? null, count: entries.length, entries });
  } catch (err) {
    logger.error("stats", "查询轮次轨迹明细失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

statsRouter.get("/trace", (req, res) => {
  const sessionId = req.query.sessionId as string | undefined;
  if (!sessionId) {
    res.status(400).json({ error: "sessionId 必填" });
    return;
  }
  const kind = req.query.kind as string | undefined;
  const limit = Math.min(Number(req.query.limit) || 200, 1000);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  try {
    const entries = sessionManager.getTracePage(sessionId, kind, limit, offset);
    res.json({ sessionId, kind: kind ?? null, count: entries.length, entries });
  } catch (err) {
    logger.error("stats", "查询 Agent 轨迹失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 能力 B-2：前端「Agent 执行过程」执行流 — 落库（轮次终态收敛时由前端 POST）
statsRouter.post("/activity", (req, res) => {
  const body = req.body || {};
  const sessionId = body.sessionId as string | undefined;
  const messageId = body.messageId as string | undefined;
  const segments = body.segments;
  const terminal = body.terminal === true;
  if (!sessionId || !messageId || !Array.isArray(segments)) {
    res.status(400).json({ error: "sessionId / messageId / segments 必填" });
    return;
  }
  try {
    // #244（扫描 P0-2）：saveActivity 现在返回真实布尔值——DB 写失败必须让前端看见，
    // 此前恒吞错、路由恒 200，导致前端 #243 的落库重试/告警永远不触发。
    // #270（三轮审查 P1）：透传 terminal 终态锁——服务端拒绝终态后的过期增量覆盖。
    // 类型断言兼容 core dist 未重建时仍为 3 参旧签名：多传的第 4 参被忽略，行为不变。
    const ok = (sessionManager.saveActivity as (...args: unknown[]) => boolean | void)(sessionId, messageId, segments, terminal);
    if (ok === false) {
      logger.error("stats", "保存 Agent 执行流失败：session-manager 落库返回 false");
      res.status(500).json({ error: "执行流落库失败" });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    logger.error("stats", "保存 Agent 执行流失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// #34 工具能力清单：列出 Agent 注册的全部工具（供前端展示「我们的 agent 有哪些能力」）
statsRouter.get("/tools", async (_req, res) => {
  try {
    const tools = await agentService.getToolCatalog();
    res.json({ count: tools.length, tools });
  } catch (err) {
    logger.error("stats", "查询工具清单失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 能力 B-2 补（#25）：前端「本轮对话总结」落库（轮末收敛时由前端 POST）
statsRouter.post("/round-summary", (req, res) => {
  const body = req.body || {};
  const sessionId = body.sessionId as string | undefined;
  const messageId = body.messageId as string | undefined;
  const summary = body.summary;
  if (!sessionId || !messageId || summary == null) {
    res.status(400).json({ error: "sessionId / messageId / summary 必填" });
    return;
  }
  try {
    // #244（扫描 P0-2）：同 saveActivity，DB 写失败回 5xx 让前端可感知/重试。
    const ok = (sessionManager.saveRoundSummary as (...args: unknown[]) => boolean | void)(sessionId, messageId, summary);
    if (ok === false) {
      logger.error("stats", "保存本轮总结失败：session-manager 落库返回 false");
      res.status(500).json({ error: "总结落库失败" });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    logger.error("stats", "保存本轮总结失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 能力 B-2 补（#25）：前端「本轮对话总结」回放（刷新后按会话还原）
statsRouter.get("/round-summary", (req, res) => {
  const sessionId = req.query.sessionId as string | undefined;
  if (!sessionId) {
    res.status(400).json({ error: "sessionId 必填" });
    return;
  }
  try {
    const summaries = sessionManager.getRoundSummaries(sessionId);
    res.json({ sessionId, summaries });
  } catch (err) {
    logger.error("stats", "查询本轮总结失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
// 能力 B-2：前端「Agent 执行过程」执行流 — 回放（刷新后按会话还原历史执行过程）
statsRouter.get("/activity", (req, res) => {
  const sessionId = req.query.sessionId as string | undefined;
  if (!sessionId) {
    res.status(400).json({ error: "sessionId 必填" });
    return;
  }
  try {
    const streams = sessionManager.getActivity(sessionId);
    res.json({ sessionId, streams });
  } catch (err) {
    logger.error("stats", "查询 Agent 执行流失败", err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
