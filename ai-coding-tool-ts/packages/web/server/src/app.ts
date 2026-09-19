import express, { type Express } from "express";
import cors from "cors";
import { createServer, type Server } from "http";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { chatRouter } from "./routes/chat.js";
import { sessionRouter } from "./routes/session.js";
import { projectRouter } from "./routes/project.js";
import { configRouter } from "./routes/config.js";
import { memoryRouter } from "./routes/memory.js";
import { trustRouter } from "./routes/trust.js";
import { statsRouter } from "./routes/stats.js";
import { authMiddleware } from "./auth.js";
import { setupWebSocket } from "./ws/chat-ws.js";

/** 前端构建产物（dist）目录，用于托管静态资源与兜底 HTML。 */
const __dirname = dirname(fileURLToPath(import.meta.url));
const distPath = join(__dirname, "..", "..", "dist");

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
  app.use(express.json());

  // F3：全站鉴权中间件（默认关闭，仅当 AUTH_TOKEN 环境变量设置时启用 Bearer 校验）
  app.use(authMiddleware);

  app.use("/api/chat", chatRouter);
  app.use("/api/workspaces", sessionRouter);
  app.use("/api/project", projectRouter);
  app.use("/api/config", configRouter);
  app.use("/api/memory", memoryRouter);
  app.use("/api/trust", trustRouter);
  app.use("/api/stats", statsRouter);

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
