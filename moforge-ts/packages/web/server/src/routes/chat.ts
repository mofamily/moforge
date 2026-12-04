/**
 * Chat。
 *
 * 导出符号：chatRouter。
 */
import { Router } from "express";

import { randomUUID } from "node:crypto";

import { agentService, type QueuePolicy } from "../services/agent-service.js";

import { getSessionManager, dataPath } from "@moforge/core";
import { logger } from "../logger.js";

import { loadConfig } from "./config.js";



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

    logger.error("chat", `GET /messages sessionId=${sessionId} 异常`, err);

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

    // #60:关键操作日志——手动压缩成功（前后条数）

    logger.info("chat", `[压缩] 会话 ${sessionId} 压缩完成 ${result.beforeCount ?? "?"} → ${result.afterCount ?? "?"} 条`);

    res.json(result);

  } catch (err: any) {

    logger.error("chat", `POST /compact sessionId=${sessionId} 异常`, err);

    res.status(500).json({ ok: false, error: err?.message || String(err) });

  }

});



chatRouter.get("/task-state", async (req, res) => {

  const sessionId = req.query.sessionId as string;

  if (!sessionId) return res.status(400).json({ error: "sessionId is required" });

  let snapshot: {

    plan: { id: string; sessionId: string; status: string; currentStepIndex: number; stepsCount: number; startedAt?: string; completedAt?: string } | null;

    steps: unknown[]; stepsTree: unknown[]; toolCalls: unknown[]; simpleTaskDone: boolean;

  } = { plan: null, steps: [], stepsTree: [], toolCalls: [], simpleTaskDone: false };

  let queryFailed = false;

  try {

    snapshot = sessionManager.getLatestTaskSnapshot(sessionId);

  } catch (err) {

    // §Step1：发生异常时打错误日志，绝不让前端轮询撞 500

    logger.error("chat", `GET /task-state sessionId=${sessionId} getLatestTaskSnapshot 异常`, err);

    queryFailed = true;

  }

  // §S1/L1：即使无 plan，若后台 agent 仍有挂起中断，也要让前端恢复卡片（覆盖 run() 直接模式）

  let hasPendingInterrupt = false;

  // #247（扫描 P0-5/P0-7）：查询失败必须与「确无挂起/确未运行」区分开。
  // 此前两处 catch 都吞成 false，懂看门狗的前端会把「查不到」当「已结束」→ 把真在跑的任务判死。
  // queryFailed 已在 snapshot 查询处声明；这里只累加，不重复声明。

  try {

    hasPendingInterrupt = agentService.hasPendingInterrupt(sessionId);

  } catch (err) {

    queryFailed = true;

    logger.error("chat", `GET /task-state sessionId=${sessionId} hasPendingInterrupt 查询异常`, err);

  }

  // §L7：若后台 agent 处于主运行循环进行中（thinking/acting，含挂起中断态），让前端重建 WS 订阅实时刷新 UI

  let isRunning = false;

  try {

    isRunning = agentService.isRunning(sessionId);

  } catch (err) {

    queryFailed = true;

    logger.error("chat", `GET /task-state sessionId=${sessionId} isRunning 查询异常`, err);

  }

  // #113：读路径自愈——计划卡 running/pending 但后端确无在途运行且无挂起中断 = 陈旧计划

  //（进程重启 / run 异常结束残留，#108 只防新增不治存量）。当场置 cancelled 并返回修正值：

  // 存量脏数据随首次打开自愈，前端 planRunning 不再恒真（假运行扫光条 / 轮询的根因）。

  // #247（扫描 P1-1）：queryFailed 时绝不写回 cancelled——DB/内存查询瞬时失败会让 !isRunning
  // 成立，一次抖动就永久毁掉运行中的计划（用户看到「计划被取消但 agent 还在跑」）。
  if (!queryFailed && snapshot.plan && (snapshot.plan.status === "running" || snapshot.plan.status === "pending") && !isRunning && !hasPendingInterrupt) {

    try {

      sessionManager.updateTaskPlan(snapshot.plan.id, { status: "cancelled", completedAt: new Date().toISOString() });

      snapshot.plan.status = "cancelled";

    } catch { /* 自愈失败不影响返回 */ }

  }

  // §3.1 队列可见性：暴露排队深度与当前生效的队列策略，前端用于渲染「排队中 N 条」徽标

  let queueDepth = 0;

  let queuePolicy: QueuePolicy = "serial";

  try {

    const qs = agentService.getQueueState(sessionId);

    queueDepth = qs.depth;

    queuePolicy = qs.policy;

  } catch { /* 查询失败按空队列/默认策略处理 */ }

  // #上下文持久化：回放该会话最近一次「上下文占用快照」（无记录为 null，前端保持空态），修「切回会话显示 0 / 窗口上限」

  let lastContextUsage: unknown = null;

  try {

    lastContextUsage = sessionManager.getContextUsage(sessionId);

  } catch { /* 查询失败按无快照处理 */ }

  if (!lastContextUsage) {

    // #104 续：旧会话无落库快照时，用「消息字符 ÷ 4」粗估兜底（对齐 #59 估算口径），estimated=true 标注。

    // 让打开任何历史会话都能看到量级正确的占用而非恒 0；新会话产生新用量后以落库快照（实测口径）为准。

    try {

      const msgs = (await agentService.getMessages(sessionId)) as any[];

      let chars = 0;

      for (const m of msgs) chars += String(m?.content || "").length;

      const est = Math.round(chars / 4);

      if (est > 0) {

        lastContextUsage = { historyTokens: est, retrievedTokens: 0, contextTokens: 0, totalTokens: est, retrievedTurns: 0, topics: [], estimated: true };

        // #115 自审修复：估算结果写回 context_usage 表缓存——否则无快照会话每次轮询（2-3s 一发）

        // 都会全量 loadSession 重算字符数。写回后后续轮询直接命中快照；真实运行产生新快照时自然覆盖。

        try {

          sessionManager.saveContextUsage(sessionId, lastContextUsage);

        } catch { /* 缓存写失败仅影响性能，不影响返回 */ }

      }

    } catch { /* 估算失败保持 null，前端维持空态 */ }

  }

  // #247（扫描 P0-7）：queryFailed 随快照下发，前端看门狗据此跳过本轮判定（不把「查不到」当「已结束」）。
  res.json({ ...snapshot, hasPendingInterrupt, isRunning, queryFailed, queueDepth, queuePolicy, lastContextUsage });

});



/** GET /tool-calls?stepId=&messageId= — 按步骤或消息查询规范化工具调用（tool_calls 表）。 */

chatRouter.get("/tool-calls", (req, res) => {

  const stepId = req.query.stepId as string | undefined;

  const messageId = req.query.messageId as string | undefined;

  if (!stepId && !messageId) {

    return res.status(400).json({ error: "stepId or messageId is required" });

  }

  try {

    const rows = stepId

      ? sessionManager.getToolCallsByStep(stepId)

      : sessionManager.getToolCallsByMessage(messageId as string);

    res.json(rows);

  } catch (err) {

    logger.error("chat", "GET /tool-calls 异常", err);

    res.json([]);

  }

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

  // #99：apiKey 一律以服务端持久化配置为准，绝不信任前端回传（前端只持有脱敏掩码）。

  // 按 providerId 从磁盘读取真实密钥；仅当服务端无该 provider 配置时，才保守回退请求体。

  const providerId = config.providerId || "deepseek";

  let resolvedApiKey = config.apiKey || "";

  try {

    const serverCfg = loadConfig();

    const serverProvider = serverCfg.providers.find((p: any) => p.id === providerId);

    if (serverProvider?.apiKey) resolvedApiKey = serverProvider.apiKey;

  } catch { /* 回退到请求体携带的 key */ }



  agentService.runAgent(sessionId, message, {

    // 复用前端发送的 assistantId 作为权威主键，刷新回放时执行流 key 与消息 id 对齐

    assistantId: (req.body as any)?.assistantId,

    providerId,

    apiKey: resolvedApiKey,

    model: config.model || "deepseek-chat",

    baseURL: config.baseURL || "https://api.deepseek.com/v1",

    // #187：0 = 不限制轮次，用 `??` 保留（`||` 会把 0 吞成默认值）
    maxTurns: config.maxTurns ?? 30,

    // 【#154 真修复】透传前端按模型窗口推导的上下文预算——此前该字段在本层被丢弃，

    // AgentLoop/Composer 拿不到就恒吃 8192 默认值（「显示 128k 实际 8k」的真正断点）。

    maxContextTokens: config.maxContextTokens,
    // #187：轮末总结输出预算（token），前端设置页可调
    summaryMaxTokens: config.summaryMaxTokens,

    toolTimeout: config.toolTimeout || 120,

    // #163：中断等待时长与超时处理方式透传（0 = 永不超时）。用 typeof 判定而非 `||`，
    // 否则 0 会被吞成默认值。

    interruptTimeoutMs:
      typeof config.interruptTimeoutMs === "number" ? config.interruptTimeoutMs : undefined,

    interruptTimeoutAction: config.interruptTimeoutAction,

    projectPath: config.projectPath || "",

    execution: config.execution,

    // §4.8 权限策略透传（此前断在这一层 → core 永远吃默认值）；

    // 不做兜底默认，交由 core 的 normalize* 统一裁决，避免两处默认值打架

    permissionPreset: config.permissionPreset,

    supervision: config.supervision,

    // §3.1 队列优先级透传（priority 策略下生效，数值越大越先出队）

    queuePriority: config.queuePriority,

    // §多模态持久化：前端上传后回传的附件，随消息落库回链

    attachments: (req.body as any)?.attachments,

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



/** POST /queue-policy — 设置某会话的队列策略（serial / drop_oldest / priority / reject）与可选容量上限。 */

chatRouter.post("/queue-policy", (req, res) => {

  const { sessionId, policy, maxQueue } = req.body || {};

  if (!sessionId) return res.status(400).json({ error: "sessionId required" });

  const allowed: QueuePolicy[] = ["serial", "drop_oldest", "priority", "reject"];

  if (!allowed.includes(policy)) {

    return res.status(400).json({ error: `invalid policy, expect one of ${allowed.join(", ")}` });

  }

  agentService.setQueuePolicy(sessionId, policy as QueuePolicy, typeof maxQueue === "number" ? maxQueue : undefined);

  const qs = agentService.getQueueState(sessionId);

  res.json({ ok: true, policy: qs.policy, maxQueue: qs.maxQueue, queueDepth: qs.depth });

});



/** POST /clear-queue — 清空某会话的排队消息（不中断在途任务）。 */

chatRouter.post("/clear-queue", (req, res) => {

  const { sessionId } = req.body || {};

  if (!sessionId) return res.status(400).json({ error: "sessionId required" });

  agentService.clearQueue(sessionId);

  res.json({ ok: true });

});



import * as fs from "fs";

import * as nodePath from "path";

import { applyAcceptedLines } from "@moforge/core";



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

    if (!workspace) return res.status(400).json({ error: "workspace missing" });

    const abs = nodePath.resolve(workspace, relPath);

    const rel = nodePath.relative(nodePath.resolve(workspace), abs);

    if (rel.startsWith("..") || nodePath.isAbsolute(rel)) {

      return res.status(403).json({ error: "path escapes workspace" });

    }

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





/**

 * POST /upload — 多模态附件（图片/视频/音频）落盘 + 写元数据（§多模态持久化）。

 * 前端把 base64 dataUrl 发来（避免引入 multer 新依赖），服务端解码后写到

 * <dataPath>/uploads/<sessionId>/<uuid>.<ext>，并通过 SessionManager.saveAttachment 落库。

 * 返回 { id, kind, mime, ext, url }，供消息体引用与历史回放渲染。

 */

const UPLOAD_ALLOWED: Record<string, { kind: "image" | "video" | "audio"; ext: string }> = {

  "image/png": { kind: "image", ext: "png" },

  "image/jpeg": { kind: "image", ext: "jpg" },

  "image/jpg": { kind: "image", ext: "jpg" },

  "image/webp": { kind: "image", ext: "webp" },

  "image/gif": { kind: "image", ext: "gif" },

  "video/mp4": { kind: "video", ext: "mp4" },

  "video/webm": { kind: "video", ext: "webm" },

  "audio/mpeg": { kind: "audio", ext: "mp3" },

  "audio/ogg": { kind: "audio", ext: "ogg" },

  "audio/wav": { kind: "audio", ext: "wav" },

};

const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;



/**

 * #13 修复：按真实文件 magic number 嗅探媒体类型，避免「客户端伪造 mime 声明」绕过白名单。

 * 仅校验声明的 mime 不够（攻击者可在 dataUrl 中声明 image/png 却塞入 HTML/可执行内容），

 * 必须比对文件头字节签名，且签名类型须与声明白名单的 kind 一致才放行。

 */

function sniffKind(buf: Buffer): "image" | "video" | "audio" | null {

  if (!buf || buf.length < 12) return null;

  // PNG: 89 50 4E 47

  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image";

  // JPEG: FF D8 FF

  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image";

  // GIF: 47 49 46 38 (GIF8)

  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "image";

  // RIFF 容器：WEBP / WAV（凭子类型区分）

  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) {

    const sub = buf.slice(8, 12).toString("ascii");

    if (sub === "WEBP") return "image";

    if (sub === "WAVE") return "audio";

    return null;

  }

  // WEBM: 1A 45 DF A3 (EBML)

  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return "video";

  // MP4: 偏移 4 处为 "ftyp"

  if (buf.slice(4, 8).toString("ascii") === "ftyp") return "video";

  // MP3: ID3(49 44 33) 或 MPEG 帧同步(FF Ex)

  if ((buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return "audio";

  // OGG: 4F 67 67 53 (OggS)

  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return "audio";

  return null;

}



chatRouter.post("/upload", async (req, res) => {

  try {

    const { sessionId, dataUrl, mime } = (req.body || {}) as { sessionId?: string; dataUrl?: string; mime?: string };

    if (!sessionId || !dataUrl) return res.status(400).json({ error: "sessionId & dataUrl required" });

    if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) return res.status(400).json({ error: "invalid sessionId" });

    const mt = mime || (dataUrl.match(/^data:([^;]+);base64,/) || [])[1] || "";

    const spec = UPLOAD_ALLOWED[mt];

    if (!spec) return res.status(415).json({ error: `unsupported media type: ${mt}` });

    const m = dataUrl.match(/^data:[^;]*;base64,(.*)$/s);

    if (!m) return res.status(400).json({ error: "invalid dataUrl" });

    const buf = Buffer.from(m[1], "base64");

    if (buf.length === 0) return res.status(400).json({ error: "empty file" });

    if (buf.length > UPLOAD_MAX_BYTES) return res.status(413).json({ error: "file too large" });

    // #13 修复：按真实文件 magic number 校验内容类型，且须与声明白名单 kind 一致（伪造 mime 一律拒）

    const realKind = sniffKind(buf);

    if (!realKind || realKind !== spec.kind) {

      return res.status(415).json({ error: "file content does not match declared media type" });

    }



    const mgr: any = sessionManager;

    // 保证 conversations 行存在以越过 attachments 表外键约束（会话首次上传时尚未落库）

    if (!mgr.getSessionMeta(sessionId)) {

      mgr.saveSession(sessionId, sessionId, [], "", "");

    }

    const id = randomUUID();

    const rel = nodePath.join("uploads", sessionId, `${id}.${spec.ext}`);

    const abs = dataPath(rel);

    fs.mkdirSync(nodePath.dirname(abs), { recursive: true });

    fs.writeFileSync(abs, buf);

    mgr.saveAttachment(sessionId, {

      kind: spec.kind,

      mime: mt,

      ext: spec.ext,

      size: buf.length,

      storedPath: rel,

      messageId: null,

    });

    res.json({ id, kind: spec.kind, mime: mt, ext: spec.ext, url: `/api/chat/attachment/${id}` });

  } catch (err: any) {

    res.status(500).json({ error: err?.message || String(err) });

  }

});



/**

 * GET /attachment/:id — 取回已落盘的多模态附件（历史回放渲染缩略图用）。

 * 路径强制限制在 <dataPath> 内，杜绝目录穿越。

 */

chatRouter.get("/attachment/:id", (req, res) => {

  try {

    const id = req.params.id;

    if (!/^[A-Za-z0-9_-]+$/.test(id)) return res.status(400).json({ error: "invalid id" });

    const mgr: any = sessionManager;

    const row = mgr.getAttachmentById?.(id);

    if (!row) return res.status(404).json({ error: "attachment not found" });

    const abs = dataPath(row.storedPath);

    const root = nodePath.resolve(dataPath());

    const resolved = nodePath.resolve(abs);

    // #21 修复：必须带路径分隔符判定，否则 root="C:\\data\\uploads" 会被 "C:\\data\\uploads_evil\\x" 前缀绕过

    if (resolved !== root && !resolved.startsWith(root + nodePath.sep)) return res.status(403).json({ error: "forbidden" });

    if (!fs.existsSync(resolved)) return res.status(404).json({ error: "file missing" });

    res.setHeader("Content-Type", row.mime);

    res.setHeader("Cache-Control", "private, max-age=31536000, immutable");

    fs.createReadStream(resolved).pipe(res);

  } catch (err: any) {

    res.status(500).json({ error: err?.message || String(err) });

  }

});

