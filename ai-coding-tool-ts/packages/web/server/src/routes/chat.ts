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
  // §防御性：DB 异常不应回 500 而卡死前端（曾因 taskPlan 等表异常导致整个会话加载失败）
  try {
    const messages = await agentService.getMessages(sessionId);
    res.json(messages);
  } catch (err) {
    console.error(`[chat/messages] sessionId=${sessionId} 异常:`, err);
    res.json([]);
  }
});

/** GET /task-state?sessionId= — 获取该会话最近一次任务计划的状态快照。
 *  §Step1：所有调用路径均包 try/catch，避免单点异常导致整个面板卡死（曾因 getLatestTaskSnapshot 内部
 *  DB 异常回 500，前端轮询一致撞墙，导致系统"直接卡住"）。 */
/** POST /compact — 手动压缩上下文（把较早对话摘要落库，释放上下文窗口，对标第三方 Agent）。 */
chatRouter.post("/compact", async (req, res) => {
  const sessionId = (req.body && req.body.sessionId) as string;
  if (!sessionId) return res.status(400).json({ ok: false, error: "sessionId is required" });
  try {
    const result = await agentService.compactSession(sessionId);
    res.json(result);
  } catch (err: any) {
    console.error(`[chat/compact] sessionId=${sessionId} 异常:`, err);
    res.status(500).json({ ok: false, error: err?.message || String(err) });
  }
});

chatRouter.get("/task-state", (req, res) => {
  const sessionId = req.query.sessionId as string;
  if (!sessionId) return res.status(400).json({ error: "sessionId is required" });
  let snapshot: {
    plan: { id: string; sessionId: string; status: string; currentStepIndex: number; stepsCount: number; startedAt?: string; completedAt?: string } | null;
    steps: unknown[]; stepsTree: unknown[]; toolCalls: unknown[]; simpleTaskDone: boolean;
  } = { plan: null, steps: [], stepsTree: [], toolCalls: [], simpleTaskDone: false };
  try {
    snapshot = sessionManager.getLatestTaskSnapshot(sessionId);
  } catch (err) {
    // §Step1：发生异常时打错误日志，绝不让前端轮询撞 500
    console.error(`[chat/task-state] sessionId=${sessionId} getLatestTaskSnapshot 异常:`, err);
  }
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
    // 复用前端发送的 assistantId 作为权威主键，刷新回放时执行流 key 与消息 id 对齐
    assistantId: (req.body as any)?.assistantId,
    providerId: config.providerId || "deepseek",
    apiKey: config.apiKey || "",
    model: config.model || "deepseek-chat",
    baseURL: config.baseURL || "https://api.deepseek.com/v1",
    maxTurns: config.maxTurns || 30,
    toolTimeout: config.toolTimeout || 120,
    projectPath: config.projectPath || "",
    execution: config.execution,
    // §4.8 权限策略透传（此前断在这一层 → core 永远吃默认值）；
    // 不做兜底默认，交由 core 的 normalize* 统一裁决，避免两处默认值打架
    permissionPreset: config.permissionPreset,
    supervision: config.supervision,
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

import * as fs from "fs";
import * as nodePath from "path";
import { applyAcceptedLines } from "@ai-tool/core";

/**
 * POST /apply-diff — Inline Diff 逐条 accept/reject 后写回文件（§6.10）。
 * 前端把每条变更行的接受与否（accepted[]）传回，后端用 old/new 重建新内容并写盘。
 */
chatRouter.post("/apply-diff", async (req, res) => {
  const { sessionId, path: relPath, oldContent, newContent, accepted } = req.body || {};
  if (!sessionId || !relPath) return res.status(400).json({ error: "sessionId & path required" });
  try {
    const sess = sessionManager.getSessionMeta(sessionId);
    // 两层目录模型（§2.4）：agent 运行根 = 任务子目录（层2），diff 相对路径以其为基准；旧会话回退层1
    const workspace = sess?.workspaceDir?.trim() || sess?.projectPath || "";
    const abs = nodePath.resolve(workspace, relPath);
    const reconstructed = Array.isArray(accepted)
      ? applyAcceptedLines(oldContent || "", newContent || "", accepted)
      : (newContent || "");
    fs.mkdirSync(nodePath.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, reconstructed, "utf-8");
    res.json({ ok: true, path: relPath, length: reconstructed.length });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

/** POST /thoughts — 保存一条思考标注（📌，§6.8）。 */
chatRouter.post("/thoughts", (req, res) => {
  const { sessionId, content, category, stepId } = req.body || {};
  if (!sessionId || !content) return res.status(400).json({ error: "sessionId & content required" });
  try {
    sessionManager.saveThought(`th-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, sessionId, content, category || "general", stepId);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

/** GET /thoughts?sessionId= — 读取思考标注列表。 */
chatRouter.get("/thoughts", (req, res) => {
  const sessionId = req.query.sessionId as string;
  if (!sessionId) return res.status(400).json({ error: "sessionId required" });
  try {
    res.json(sessionManager.getThoughts(sessionId));
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

/** POST /thoughts/hide — 隐藏/显示某类思考（§10.1）。 */
chatRouter.post("/thoughts/hide", (req, res) => {
  const { id, hidden } = req.body || {};
  if (!id) return res.status(400).json({ error: "id required" });
  try {
    sessionManager.setThoughtHidden(id, !!hidden);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

/** GET /replay-events?sessionId= — 读取原始事件流（§10.4 层2 重放）。 */
chatRouter.get("/replay-events", (req, res) => {
  const sessionId = req.query.sessionId as string;
  if (!sessionId) return res.status(400).json({ error: "sessionId required" });
  try {
    res.json(sessionManager.getAgentEvents(sessionId));
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

/** POST /tool-rerun — 单步重跑某工具（§6.7 ↻）。 */
chatRouter.post("/tool-rerun", (req, res) => {
  const { sessionId, toolName, params } = req.body || {};
  if (!sessionId || !toolName) return res.status(400).json({ error: "sessionId & toolName required" });
  try {
    agentService.rerunTool(sessionId, toolName, params || {});
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});
