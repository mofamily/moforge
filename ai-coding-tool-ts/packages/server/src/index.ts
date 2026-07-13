/**
 * AI Coding Tool - 浏览器版后端服务器
 *
 * 架构:
 *   REST API (Express)   - 会话管理、配置、模型、文件浏览
 *   WebSocket (ws)       - Agent 实时对话（流式 LLM + 工具调用）
 *
 * 启动: npm run dev
 * 端口: 3001
 */

import express from "express";
import cors from "cors";
import { createServer } from "http";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { existsSync } from "fs";
import { setupWebSocket } from "./ws/handler";
import configRoutes from "./routes/config";
import sessionRoutes from "./routes/sessions";
import modelRoutes from "./routes/models";
import projectRoutes from "./routes/project";

// Express 应用：承载 REST API 与静态资源
const app = express();
// HTTP 服务：同时被 Express 与 WebSocket 共享，保证同一端口双协议共存
const server = createServer(app);
// 监听端口：默认 3001，可用环境变量 PORT 覆盖
const PORT = parseInt(process.env.PORT || "3001", 10);

const __dirname = dirname(fileURLToPath(import.meta.url));
// 前端构建产物目录（web 包 npm run build 后的输出），用于生产环境托管 SPA
const webDist = join(__dirname, "../../web/dist");

// 允许跨域（浏览器前端独立开发端口访问后端）
app.use(cors());
// 解析 JSON 请求体
app.use(express.json());

/**
 * 健康检查接口。
 *
 * 供前端或运维探测服务是否存活，返回时间戳便于排查时钟漂移。
 *
 * @param _req 请求对象（未使用）
 * @param res 响应对象
 */
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// 路由前缀挂载：各业务路由以 /api/<模块> 为前缀，便于前端统一代理与权限隔离
app.use("/api/config", configRoutes);
app.use("/api/sessions", sessionRoutes);
app.use("/api/models", modelRoutes);
app.use("/api/project", projectRoutes);

// 初始化 WebSocket 服务（绑定到同一个 HTTP server 上）
setupWebSocket(server);

// 生产环境：若存在前端构建产物，则托管 SPA 并兜底返回 index.html（前端路由回退）
if (existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get("*", (_req, res) => {
    res.sendFile(join(webDist, "index.html"));
  });
  console.log(`[AI-Tool Server] 静态文件: ${webDist}`);
}

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[AI-Tool Server] 运行在 http://localhost:${PORT}`);
  console.log(`[AI-Tool Server] WebSocket 端点: ws://localhost:${PORT}/ws`);
});
