import { Router } from "express";
import { agentService } from "../services/agent-service.js";
import { getSessionManager } from "@ai-tool/core";

/**
 * 聊天相关的 REST 路由处理器集合。
 *
 * 注意：真实的 Agent 执行是异步的，/send 在接收后立即返回 accepted，
 * 后续事件通过 WebSocket（/ws/chat）推送给客户端。
 */
export const chatRouter: Router = Router();
const sessionManager = getSessionManager();

/** GET /messages?sessionId= — 拉取某会话的完整历史消息。 */
chatRouter.get("/messages", async (req, res) => {
  const sessionId = req.query.sessionId as string;
  if (!sessionId) return res.status(400).json({ error: "sessionId is required" });
  const messages = await agentService.getMessages(sessionId);
  res.json(messages);
});

/** GET /task-state?sessionId= — 获取该会话最近一次任务计划的状态快照。 */
chatRouter.get("/task-state", (req, res) => {
  const sessionId = req.query.sessionId as string;
  if (!sessionId) return res.status(400).json({ error: "sessionId is required" });
  const snapshot = sessionManager.getLatestTaskSnapshot(sessionId);
  // §S1/L1：即使无 plan，若后台 agent 仍有挂起中断，也要让前端恢复卡片（覆盖 run() 直接模式）
  let hasPendingInterrupt = false;
  try {
    hasPendingInterrupt = agentService.hasPendingInterrupt(sessionId);
  } catch { /* 查询失败按无挂起处理 */ }
  // §L7：若后台 agent 处于主运行循环进行中（thinking/acting，含挂起中断态），让前端重建 WS 订阅实时刷新 UI
  let isRunning = false;
  try {
    isRunning = agentService.isRunning(sessionId);
  } catch { /* 查询失败按未运行处理 */ }
  res.json({ ...snapshot, hasPendingInterrupt, isRunning });
});

/**
 * GET /semantic-search?sessionId=&q=&limit= — 语义搜索会话历史消息（P1-5）。
 *
 * 后端用 Embedding 将消息与查询向量化并按相似度排序；无 embedding 能力时返回空 results
 * 并带 `degraded: true`，前端据此回退关键词匹配并提示。
 */
chatRouter.get("/semantic-search", async (req, res) => {
  const sessionId = req.query.sessionId as string;
  const q = (req.query.q as string) || "";
  const limit = parseInt((req.query.limit as string) || "10", 10) || 10;
  if (!sessionId) return res.status(400).json({ error: "sessionId is required" });
  if (!q.trim()) return res.json({ results: [], degraded: false });
  try {
    const data = await agentService.semanticSearchMessages(sessionId, q, limit);
    res.json({ results: data.results, degraded: data.degraded });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

/**
 * POST /send — 接收用户消息并启动 Agent（异步）。
 *
 * 先做参数校验（sessionId/message 必填、非空、需指定 provider），
 * 校验通过后立即返回 accepted，真正的执行在后台进行并通过 WS 推送事件。
 *
 * @param req 请求体含 sessionId / message / config
 * @param res 立即返回 accepted 状态
 */
chatRouter.post("/send", async (req, res) => {
  const { sessionId, message, config } = req.body;

  if (!sessionId || !message) {
    return res.status(400).json({ error: "sessionId and message are required" });
  }

  if (typeof message === "string" && message.trim() === "") {
    return res.status(400).json({ error: "message cannot be empty" });
  }

  if (Array.isArray(message) && message.length === 0) {
    return res.status(400).json({ error: "message cannot be empty" });
  }

  if (!config?.providerId) {
    return res.status(400).json({ error: "provider configuration is required" });
  }

  res.json({
    sessionId,
    status: "accepted",
    message: "Agent started, connect via WebSocket to receive events",
  });

  agentService.runAgent(sessionId, message, {
    providerId: config.providerId || "deepseek",
    apiKey: config.apiKey || "",
    model: config.model || "deepseek-chat",
    baseURL: config.baseURL || "https://api.deepseek.com/v1",
    maxTurns: config.maxTurns || 30,
    toolTimeout: config.toolTimeout || 120,
    projectPath: config.projectPath || "",
    execution: config.execution,
  }).catch((err) => {
    agentService.emit("agentEvent", sessionId, {
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    });
  });
});

/** POST /cancel — 取消某会话正在运行的 Agent 任务。 */
chatRouter.post("/cancel", (req, res) => {
  const { sessionId } = req.body;
  agentService.cancelAgent(sessionId);
  res.json({ sessionId, status: "cancelled" });
});
