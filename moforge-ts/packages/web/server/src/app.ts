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
import { createRequire } from "module";
import { chatRouter } from "./routes/chat.js";
import { sessionRouter } from "./routes/session.js";
import { projectRouter } from "./routes/project.js";
import { configRouter } from "./routes/config.js";
import { systemRouter } from "./routes/system.js";
import { memoryRouter } from "./routes/memory.js";
import { trustRouter } from "./routes/trust.js";
import { statsRouter } from "./routes/stats.js";
import { ragRouter } from "./routes/rag.js";
import { notificationRouter } from "./routes/notification.js";
import { dataRouter } from "./routes/data.js";
import { skillsRouter } from "./routes/skills.js";
import { authMiddleware } from "./auth.js";
import { setupWebSocket } from "./ws/chat-ws.js";
import { setupRouter } from "./routes/setup.js";
import { logger } from "./logger.js";
import { mountFamilyRoutes } from "./family-routes.js";
import { autonomyRouter } from "./services/autonomy-service.js";

/** 前端构建产物（dist）目录，用于托管静态资源与兜底 HTML。#216：桌面端可用 MOFORGE_STATIC_DIR（旧 AI_TOOL_STATIC_DIR 兼容）覆盖（指向 element 构建产物）。 */
const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * #232 审核修正（启动阻断级）：此前这里用**静态具名 import** 引入 core 的 brandEnv。
 * core 是 CommonJS，web server 是 ESM —— 静态具名 import 依赖 cjs-module-lexer 静态识别导出名。
 * 若 core 的 dist 尚未重建（本项目约定由用户手动 `pnpm --filter @moforge/core build`），
 * ESM **链接期**就会抛 `Named export 'brandEnv' not found`，
 * 导致 app.js 导入失败 → index.ts 启动失败 → **整个 web server 起不来**（不只是该功能失效）。
 *
 * 改为 CommonJS require + 能力探测：缺属性只返回 undefined（不抛），模块加载失败被 try/catch 兜住，
 * 与 routes/skills.ts 的动态 import 范式一致。
 */
function readBrandEnv(key: string): string | undefined {
  try {
    const requireCjs = createRequire(import.meta.url);
    const core: any = requireCjs("@moforge/core");
    if (core && typeof core.brandEnv === "function") {
      const dir = core.brandEnv(key);
      return dir ? String(dir) : undefined;
    }
  } catch { /* core dist 陈旧 / 加载失败：用兜底路径 */ }
  return undefined;
}

const distPath = readBrandEnv("STATIC_DIR") || join(__dirname, "..", "..", "dist");

/**
 * 创建并配置 Express 应用与 HTTP 服务。
 *
 * 挂载 CORS、JSON 解析、四个 REST 路由（chat/session/project/config），
 * 健康检查 /api/health，静态资源，以及 SPA 兜底路由（* 回退到 index.html）。
 * 最后初始化 WebSocket 服务（/ws/chat）。
 *
 * @returns 已配置好的 Express app 与底层 HTTP server（供 listen 使用）
 */
export function createApp(options: { familyToken?: string } = {}): { app: Express; httpServer: Server } {
  const app = express();
  const httpServer = createServer(app);

  app.use(cors());
  // P1-6：限制 JSON 请求体大小（默认无限制易被大请求打满内存），10mb 覆盖常规对话/附件元数据
  app.use(express.json({ limit: "10mb" }));

  // 家族调用使用 dataDir/token，必须早于可选 AUTH_TOKEN 全站鉴权；两者互不替代。
  mountFamilyRoutes(app, () => options.familyToken);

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
  app.use("/api/notifications", notificationRouter);
  app.use("/api/data", dataRouter);
  app.use("/api/skills", skillsRouter);
  // 自主运行（M4）：必须在 express.static 与 SPA 兜底（app.get("*")）之前挂载，
  // 否则 GET /api/autonomy/* 会被兜底接住返回 index.html（POST 不受影响，实测踩坑）
  app.use("/api/autonomy", autonomyRouter());

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", version: "0.1.0" });
  });

  // v3 §14.1：正常服务也要回答 setup 状态，否则前端守卫的 fetch 会被 SPA 兜底吞成 index.html。
  app.get("/api/setup/status", (_req, res) => {
    res.json({
      needsSetup: false,
      setupReason: "",
      dataDir: process.env.MOFORGE_DATA_DIR || "",
      // launcher/bootstrap 注入的 env 是正常托管，不算"用户手动覆盖"
      envOverride: !process.env.MOFORGE_DATA_DIR_MANAGED
        && Boolean(process.env.MOFORGE_DATA_DIR || process.env.MOFANG_DATA_DIR),
    });
  });
  app.use("/api/setup", setupRouter);

  // 2026-12-13：静态资源禁缓存——360 等国产浏览器 HMR/缓存极顽固，强制每次取最新 dist
  app.use(express.static(distPath, {
    setHeaders: (res) => {
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
    },
  }));

  app.get("*", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.sendFile(join(distPath, "index.html"));
  });

  setupWebSocket(httpServer);

  return { app, httpServer };
}
