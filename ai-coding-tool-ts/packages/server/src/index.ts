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

const app = express();
const server = createServer(app);
const PORT = parseInt(process.env.PORT || "3001", 10);

const __dirname = dirname(fileURLToPath(import.meta.url));
const webDist = join(__dirname, "../../web/dist");

app.use(cors());
app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api/config", configRoutes);
app.use("/api/sessions", sessionRoutes);
app.use("/api/models", modelRoutes);
app.use("/api/project", projectRoutes);

setupWebSocket(server);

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
