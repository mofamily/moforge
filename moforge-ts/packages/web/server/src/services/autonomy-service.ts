/**
 * 自主运行服务层接线（web/server 侧，design.md §4"接线层"）。
 *
 * 职责：① 组装 AutonomyDeps（server logger 适配、白名单 ToolRegistry、通知路由）；
 * ② 注册 /api/autonomy/* 路由；③ 启停生命周期。
 * 非侵入：本文件与 core 的 runtime/autonomy/ 均为新增；既有文件改动仅两处增量——
 * core/src/index.ts 的 export 块与本服务在 web/server/src/index.ts 的 setupAutonomy({app}) 一行。
 */
import { Router } from "express";
import {
  AUTONOMY_SESSION_ID,
  LOG_SCOPE,
  TICK_TOOL_WHITELIST,
  ToolRegistry,
  AutonomyStore,
  autonomyDbExists,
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
import type { AutonomyDeps, AutonomyHandle, AutonomyLogger, GoalRecord } from "@moforge/core";
import { logger } from "../logger.js";

let activeHandle: AutonomyHandle | null = null;

/** goals 合法状态（GoalRecord.status 白名单；PATCH 入参校验用） */
const GOAL_STATUSES: ReadonlySet<string> = new Set(["active", "paused", "done", "failed"]);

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

/** 工作区根目录解析（setupAutonomy 与热启停共用同一来源） */
async function resolveWorkspacePath(): Promise<string> {
  const cfg = await configStore.load();
  return (cfg as { workspaceRoot?: string }).workspaceRoot || process.cwd();
}

/**
 * 自主运行开关（M4）：写配置并热重建 handle。
 * 启用：持久化 enabled=true 后重新装配（Noop→Enabled 热启动；已 Enabled 先停再起保证配置重读）。
 * 停用：走 handle.stop()（REQ-F2 急停语义——持久化停止，重启后保持）。
 * 失败如实返回错误，不影响主服务（NFR-7）。
 */
async function setAutonomyEnabled(enabled: boolean): Promise<{ ok: boolean; enabled: boolean; error?: string }> {
  try {
    if (!enabled) {
      activeHandle?.stop(); // NoopHandle 空操作；EnabledHandle 急停并持久化 enabled=false
      activeHandle = await startAutonomy(await buildDeps(await resolveWorkspacePath()), adaptLogger());
      logger.info(LOG_SCOPE, "admin 关闭自主运行（REQ-F2 持久化）");
      return { ok: true, enabled: false };
    }
    // 启用前先落停（若当前在跑），再写 enabled=true，再重新装配——避免 EnabledHandle.stop 把刚写的 true 冲掉
    if (activeHandle?.isEnabled()) activeHandle.stop();
    const store = new AutonomyStore();
    try {
      store.saveConfig({ ...store.loadConfig(), enabled: true });
    } finally {
      store.close();
    }
    activeHandle = await startAutonomy(await buildDeps(await resolveWorkspacePath()), adaptLogger());
    logger.info(LOG_SCOPE, "admin 启用自主运行（热启动完成）");
    return { ok: true, enabled: activeHandle.isEnabled() };
  } catch (err) {
    logger.error(LOG_SCOPE, "自主运行开关切换失败", err);
    return { ok: false, enabled: activeHandle?.isEnabled() ?? false, error: String((err as Error)?.message ?? err) };
  }
}

/**
 * 自主运行路由（M4）：由 app.ts 在静态托管/SPA 兜底**之前**挂载——否则 GET 会被
 * app.get("*") 兜底接住返回 index.html（POST 不受通配 GET 影响而 GET 全部丢失，实测踩坑）。
 */
export function autonomyRouter(): Router {
  const router = Router();
  router.get("/status", (_req, res) => {
    res.json({
      ok: true,
      dbExists: autonomyDbExists(),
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

  // ── goals 管理（M4）：创建/列表/状态收口——目标生命周期与心跳回写闭环的用户入口 ──

  /** 目标列表：模块从未启用（无库）返回空态不开库（NFR-1：不产生文件痕迹）；enabled 供面板提示「保存了目标但引擎未开」 */
  router.get("/goals", (req, res) => {
    if (!autonomyDbExists()) {
      res.json({ ok: true, goals: [], dbExists: false, enabled: false });
      return;
    }
    const status = typeof req.query.status === "string" && GOAL_STATUSES.has(req.query.status)
      ? (req.query.status as GoalRecord["status"])
      : undefined;
    const store = new AutonomyStore();
    try {
      res.json({ ok: true, goals: store.listGoals(status), dbExists: true, enabled: store.loadConfig().enabled });
    } finally {
      store.close();
    }
  });

  /** 创建目标（用户显式动作，允许建库——NFR-1 的「不建库」只约束静默后台行为）：origin 恒 user（self 提案属后续里程碑）；enabled 不自动打开，返回值带 enabled 供面板提示 */
  router.post("/goals", (req, res) => {
    const body = (req.body ?? {}) as { statement?: unknown; successCriteria?: unknown; nextCheckMinutes?: unknown };
    const statement = typeof body.statement === "string" ? body.statement.trim() : "";
    if (!statement || statement.length > 500) {
      res.status(400).json({ ok: false, error: "statement 必填（1-500 字）" });
      return;
    }
    const successCriteria = typeof body.successCriteria === "string" ? body.successCriteria.trim().slice(0, 2000) : "";
    const nextRaw = Number(body.nextCheckMinutes);
    const nowIso = new Date().toISOString();
    const goal: GoalRecord = {
      id: `goal_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      statement,
      origin: "user",
      successCriteria,
      status: "active",
      nextCheckAt: Number.isFinite(nextRaw) && nextRaw >= 1 && nextRaw <= 1440
        ? new Date(Date.now() + Math.floor(nextRaw) * 60_000).toISOString()
        : null,
      progressLog: "",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const store = new AutonomyStore();
    try {
      store.insertGoal(goal);
      const enabled = store.loadConfig().enabled;
      logger.info(LOG_SCOPE, `创建目标 ${goal.id}（enabled=${enabled}）`);
      res.json({ ok: true, goal, enabled });
    } finally {
      store.close();
    }
  });

  /** 目标状态收口（完成/放弃/恢复）：模块未启用（无库）→ 404；进展备注可随状态切换追加 */
  router.patch("/goals/:id", (req, res) => {
    if (!autonomyDbExists()) {
      res.status(404).json({ ok: false, error: "autonomy 未启用（无 goals 库）" });
      return;
    }
    const status = typeof req.body?.status === "string" ? req.body.status : "";
    if (!GOAL_STATUSES.has(status)) {
      res.status(400).json({ ok: false, error: `status 必须是 ${[...GOAL_STATUSES].join("/")}` });
      return;
    }
    const progress = typeof req.body?.progress === "string" ? req.body.progress.trim().slice(0, 300) : "";
    const store = new AutonomyStore();
    try {
      const hit = store.updateGoal(req.params.id, {
        status: status as GoalRecord["status"],
        progressAppend: progress ? `\n[${new Date().toLocaleString("sv-SE")}] ${progress}（用户标记）` : "",
      });
      if (!hit) {
        res.status(404).json({ ok: false, error: `目标不存在（${req.params.id}）` });
        return;
      }
      const goal = store.listGoals().find((g) => g.id === req.params.id) ?? null;
      res.json({ ok: true, goal });
    } finally {
      store.close();
    }
  });

  /** 自主运行开关（M4）：启用=热启动调度器；停用=急停并持久化（REQ-F2）。前端面板主开关入口。 */
  router.post("/enabled", async (req, res) => {
    const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled === true;
    res.json(await setAutonomyEnabled(enabled));
  });

  return router;
}

/**
 * 唯一生命周期接线入口（web/server/src/index.ts 调用）：只装配 handle，不再挂路由
 * （路由经 autonomyRouter() 由 app.ts 在静态托管前挂载，保证 GET 可达）。
 * 默认关闭：autonomy.db 不存在或 enabled=false 时面板显示未启用，
 * 不建库、不排程、无任何后台活动（NFR-1）。
 */
export function setupAutonomy(): { ready: Promise<void> } {
  const ready = (async () => {
    try {
      activeHandle = await startAutonomy(await buildDeps(await resolveWorkspacePath()), adaptLogger());
      logger.info(LOG_SCOPE, `自主运行接线完成（enabled=${activeHandle.isEnabled()}）`);
    } catch (err) {
      // 接线失败绝不影响主服务（NFR-7 失败安全）
      logger.error(LOG_SCOPE, "自主运行启动失败（主服务不受影响）", err);
    }
  })();
  return { ready };
}
