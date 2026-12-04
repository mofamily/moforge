/**
 * 自主运行服务层接线（web/server 侧，design.md §4"接线层"）。
 *
 * 职责：① 组装 AutonomyDeps（server logger 适配、白名单 ToolRegistry、通知路由）；
 * ② 注册 /api/autonomy/* 路由；③ 启停生命周期。
 * 非侵入：本文件与 core 的 runtime/autonomy/ 均为新增；既有文件改动仅两处增量——
 * core/src/index.ts 的 export 块与本服务在 web/server/src/index.ts 的 setupAutonomy({app}) 一行。
 */
import type { Express } from "express";
import { Router } from "express";
import {
  AUTONOMY_SESSION_ID,
  LOG_SCOPE,
  TICK_TOOL_WHITELIST,
  ToolRegistry,
  buildSystemPrompt,
  configStore,
  createFileTools,
  createGitTools,
  createProcessTools,
  createProjectTools,
  createSearchTools,
  createWebTools,
  getSessionManager,
  startAutonomy,
} from "@moforge/core";
import type { AutonomyDeps, AutonomyHandle, AutonomyLogger } from "@moforge/core";
import { logger } from "../logger.js";

let activeHandle: AutonomyHandle | null = null;

/** server logger → AutonomyLogger 适配（CONVENTIONS §2.4：统一日志，禁止散落 console） */
function adaptLogger(): AutonomyLogger {
  return {
    info: (scope, msg) => logger.info(scope, msg),
    warn: (scope, msg, err) => logger.warn(scope, msg, err),
    error: (scope, msg, err) => logger.error(scope, msg, err),
  };
}

/** 用 core 工具工厂构建白名单注册表：非白名单工具根本不注册，结构性杜绝 HITL 挂起（REQ-E3） */
function buildTickToolRegistry(workspacePath: string): ToolRegistry {
  const factories = [
    createFileTools,
    createSearchTools,
    createWebTools,
    createGitTools,
    createProcessTools,
    createProjectTools,
  ];
  const registry = new ToolRegistry();
  const whitelisted = factories
    .flatMap((factory) => factory())
    .filter((tool) => TICK_TOOL_WHITELIST.has(tool.definition.function.name));
  registry.registerAll(whitelisted);
  return registry;
}

/** 通知落地：复用既有通知中心（sessionManager.addNotification，审计#3）；预算守门在 core budget 内 */
function notifyViaSessionManager(title: string, body: string): void {
  try {
    getSessionManager().addNotification({ sessionId: AUTONOMY_SESSION_ID, level: "info", title, body });
  } catch (err) {
    // 通知失败非致命（non-fatal）：心跳记录已落 autonomy.db，不影响循环
    logger.warn(LOG_SCOPE, "自主通知落库失败（非致命）", err);
  }
}

async function buildDeps(workspacePath: string): Promise<AutonomyDeps> {
  return {
    logger: adaptLogger(),
    toolRegistry: buildTickToolRegistry(workspacePath),
    workspacePath,
    getBaseSystemPrompt: async () => {
      try {
        return buildSystemPrompt(undefined, undefined, workspacePath);
      } catch (err) {
        // 提示词组装失败时降级为最小基底（TICK 段仍完整），心跳不中断（REQ-A6）
        logger.warn(LOG_SCOPE, "buildSystemPrompt 失败，使用最小基底提示词", err);
        return "你是墨坊（MoForge）的自主心跳进程，运行于用户的本机工作区。";
      }
    },
    notify: async (title, body) => notifyViaSessionManager(title, body),
  };
}

function registerRoutes(app: Express): void {
  const router = Router();
  router.get("/status", (_req, res) => {
    res.json({
      ok: true,
      enabled: activeHandle?.isEnabled() ?? false,
      snapshot: activeHandle?.snapshot() ?? { enabled: false, running: false, nextWake: null },
      tools: [...TICK_TOOL_WHITELIST],
    });
  });
  router.get("/ticks", (req, res) => {
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    res.json({ ok: true, ticks: activeHandle ? activeHandle.listRecentTicks(limit) : [] });
  });
  router.post("/stop", (_req, res) => {
    if (!activeHandle) {
      res.json({ ok: false, error: "autonomy 未启用" });
      return;
    }
    activeHandle.stop();
    logger.info(LOG_SCOPE, "admin 触发急停（REQ-F2）");
    res.json({ ok: true, stopped: true });
  });
  router.post("/trigger", async (_req, res) => {
    if (!activeHandle) {
      res.json({ ok: false, error: "autonomy 未启用" });
      return;
    }
    res.json({ ok: true, tick: await activeHandle.triggerNow() });
  });
  app.use("/api/autonomy", router);
}

/**
 * 唯一接线入口（web/server/src/index.ts 调用）。
 * 默认关闭：autonomy.db 不存在或 enabled=false 时只注册路由（面板显示未启用），
 * 不建库、不排程、无任何后台活动（NFR-1）。
 */
export function setupAutonomy(options: { app: Express }): { ready: Promise<void> } {
  registerRoutes(options.app);
  const ready = (async () => {
    try {
      const cfg = await configStore.load();
      const workspacePath = (cfg as { workspaceRoot?: string }).workspaceRoot || process.cwd();
      activeHandle = await startAutonomy(await buildDeps(workspacePath), adaptLogger());
      logger.info(LOG_SCOPE, `自主运行接线完成（enabled=${activeHandle.isEnabled()}）`);
    } catch (err) {
      // 接线失败绝不影响主服务（NFR-7 失败安全）
      logger.error(LOG_SCOPE, "自主运行启动失败（主服务不受影响）", err);
    }
  })();
  return { ready };
}
