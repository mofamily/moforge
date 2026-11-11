/**
 * App。
 *
 * 导出符号：createApp。
 */
import express, { type Express } from "express";
import cors from "cors";
import { createServer, type Server } from "http";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { chatRouter } from "./routes/chat.js";
import { sessionRouter } from "./routes/session.js";
import { projectRouter } from "./routes/project.js";
import { configRouter } from "./routes/config.js";
import { systemRouter } from "./routes/system.js";
import { memoryRouter } from "./routes/memory.js";
import { trustRouter } from "./routes/trust.js";
import { statsRouter } from "./routes/stats.js";
import { ragRouter } from "./routes/rag.js";
import { authMiddleware } from "./auth.js";
import { setupWebSocket } from "./ws/chat-ws.js";
import { logger } from "./logger.js";

/** 前端构建产物（dist）目录，用于托管静态资源与兜底 HTML。#216：桌面端可用 AI_TOOL_STATIC_DIR 覆盖（指向 element 构建产物）。 */
const __dirname = dirname(fileURLToPath(import.meta.url));
const distPath = process.env.AI_TOOL_STATIC_DIR || join(__dirname, "..", "..", "dist");

/**
 * 创建并配置 Express 应用与 HTTP 服务。
 *
 * 挂载 CORS、JSON 解析、四个 REST 路由（chat/session/project/config），
 * 健康检查 /api/health，静态资源，以及 SPA 兜底路由（* 回退到 index.html）。
 * 最后初始化 WebSocket 服务（/ws/chat）。
 *
 * @returns 已配置好的 Express app 与底层 HTTP server（供 listen 使用）
 */
export function createApp(): { app: Express; httpServer: Server } {
  const app = express();
  const httpServer = createServer(app);

  app.use(cors());
  // P1-6：限制 JSON 请求体大小（默认无限制易被大请求打满内存），10mb 覆盖常规对话/附件元数据
  app.use(express.json({ limit: "10mb" }));

  // F3：全站鉴权中间件（默认关闭，仅当 AUTH_TOKEN 环境变量设置时启用 Bearer 校验）
  app.use(authMiddleware);

  app.use((req, res, next) => {
    const url = (req.originalUrl || req.url) as string;
    if (!url.startsWith("/api/")) return next();
    if (url.includes("/api/chat/task-state") || url.includes("/api/health")) return next();
    // #60 降噪:GET（拉取/轮询类）降为 debug——仅 DEBUG 开启时显示，避免前端刷新/轮询刷屏；
    // 写操作（POST/PUT/DELETE）保持 info，保留可追溯性。
    const method = (req.method || "GET").toUpperCase();
    if (method === "GET") logger.debug("http", `${method} ${url}`);
    else logger.info("http", `${method} ${url}`);
    next();
  });

  app.use("/api/chat", chatRouter);
  app.use("/api/workspaces", sessionRouter);
  app.use("/api/project", projectRouter);
  app.use("/api/config", configRouter);
app.use("/api/system", systemRouter);
  app.use("/api/memory", memoryRouter);
  app.use("/api/trust", trustRouter);
  app.use("/api/stats", statsRouter);
  app.use("/api/rag", ragRouter);

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", version: "0.1.0" });
  });

  app.use(express.static(distPath));

  app.get("*", (_req, res) => {
    res.sendFile(join(distPath, "index.html"));
  });

  setupWebSocket(httpServer);

  return { app, httpServer };
}
