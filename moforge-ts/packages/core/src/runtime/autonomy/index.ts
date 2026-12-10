/**
 * 自主运行模块唯一对外出口（design.md §4）。
 *
 * startAutonomy(deps)：读 autonomy.db 配置 → enabled=false 时 no-op（不建库不排程，
 * NFR-1）；enabled=true 时装配调度器与心跳车道。
 * stop()：REQ-F2 急停——取消排程、持久化停止状态，重启后保持停止。
 *
 * 使用方式：仅由 web/server 的 autonomy-service 调用；CLI/桌面端接入时同样只经此出口。
 */
import { existsSync } from "fs";
import { join } from "path";
import { dataPath } from "../../config/data-dir";
import type {
  AutonomyConfigValues,
  AutonomyDeps,
  AutonomyLogger,
  SchedulerState,
  TickRunRecord,
} from "../../types/autonomy.types";
import { AUTONOMY_DB_FILE, LOG_SCOPE, TICK_RUNS_RETENTION_DAYS } from "./constants";
import { AutonomyBudget } from "./budget";
import { AutonomyScheduler, computeNextWake } from "./scheduler";
import { TickLane } from "./tick-lane";
import { AutonomyStore } from "./store";

export { computeNextWake };
export { AutonomyStore } from "./store"; // M4：goals 管理面/家族调用需在模块未启用时直接读写 autonomy.db
export type { AutonomyDeps, AutonomyLogger } from "../../types/autonomy.types";
export type { GoalRecord } from "../../types/autonomy.types"; // M4：goals API 类型（服务层/面板共用）

/** 运行句柄：服务层持有，用于急停/状态查询/历史读取/手动触发（admin 路由数据源） */
export interface AutonomyHandle {
  stop(): void;
  isEnabled(): boolean;
  /** 供 admin 路由展示的调度快照 */
  snapshot(): { enabled: boolean; running: boolean; nextWake: { atMs: number; reason: string } | null };
  /** 最近心跳记录（面板/验证用，REQ-D5 前身） */
  listRecentTicks(limit?: number): TickRunRecord[];
  /** 手动触发一轮心跳（验证/验收用；不受 enabled 关闭影响时返回 null） */
  triggerNow(): Promise<TickRunRecord | null>;
}

class NoopHandle implements AutonomyHandle {
  stop(): void {}
  isEnabled(): boolean {
    return false;
  }
  snapshot(): { enabled: boolean; running: boolean; nextWake: { atMs: number; reason: string } | null } {
    return { enabled: false, running: false, nextWake: null };
  }
  listRecentTicks(_limit?: number): TickRunRecord[] {
    return [];
  }
  async triggerNow(): Promise<TickRunRecord | null> {
    return null;
  }
}

/** DB 文件不存在 = 模块从未启用：直接返回 no-op，不产生任何文件/进程痕迹（NFR-1） */
export function autonomyDbExists(): boolean {
  return existsSync(join(dataPath(), AUTONOMY_DB_FILE));
}

export async function startAutonomy(deps: AutonomyDeps, logger: AutonomyLogger): Promise<AutonomyHandle> {
  if (!autonomyDbExists()) {
    logger.info(LOG_SCOPE, `autonomy.db 不存在——自主运行未启用，跳过启动（NFR-1 默认关闭）`);
    return new NoopHandle();
  }
  const store = new AutonomyStore();
  const cfg: AutonomyConfigValues = store.loadConfig();
  if (!cfg.enabled) {
    store.close();
    logger.info(LOG_SCOPE, `自主运行配置为关闭，跳过启动`);
    return new NoopHandle();
  }
  return startEnabled(store, cfg, deps);
}

function startEnabled(store: AutonomyStore, cfg: AutonomyConfigValues, deps: AutonomyDeps): AutonomyHandle {
  let stopped = false;
  const budget = new AutonomyBudget(cfg);
  const lane = new TickLane({ deps, store, budget });
  const scheduler = new AutonomyScheduler(
    () => schedulerState(store, cfg, stopped),
    (reason) =>
      lane.runTick(reason, {
        watchdogMs: cfg.watchdogMs,
        maxTickTurns: cfg.maxTickTurns,
        freeProviderPrefix: cfg.freeProviderPrefix,
      }),
    deps.logger,
  );
  scheduler.start();
  scheduleRetentionPrune(store, deps);

  return {
    stop() {
      stopped = true;
      scheduler.stop();
      // REQ-F2：急停持久化——重启后保持停止
      store.saveConfig({ ...cfg, enabled: false });
      deps.logger.info(LOG_SCOPE, "自主运行已急停（REQ-F2），重启后保持停止");
    },
    isEnabled: () => !stopped,
    snapshot() {
      const decision = computeNextWake(Date.now(), schedulerState(store, cfg, stopped));
      return { enabled: !stopped, running: scheduler.isRunning(), nextWake: decision };
    },
    listRecentTicks(limit?: number) {
      return store.listTickRuns(limit ?? 50);
    },
    async triggerNow() {
      if (stopped) return null;
      const result = await lane.runTick("manual trigger", {
        watchdogMs: cfg.watchdogMs,
        maxTickTurns: cfg.maxTickTurns,
        freeProviderPrefix: cfg.freeProviderPrefix,
      });
      return {
        id: result.tickId,
        startedAt: new Date(Date.now() - result.durationMs).toISOString(),
        finishedAt: new Date().toISOString(),
        reason: result.reason,
        providerId: result.providerId,
        model: result.model,
        turns: result.turns,
        toolCalls: result.toolCalls,
        verdictValue: result.verdict.value,
        verdictReason: result.verdict.reason,
        note: result.text.slice(0, 2000),
        durationMs: result.durationMs,
        status: result.status,
      };
    },
  };
}

function schedulerState(store: AutonomyStore, cfg: AutonomyConfigValues, stopped: boolean): SchedulerState {
  return {
    enabled: store.loadConfig().enabled && !stopped,
    queueDepth: 0, // M1：无外部消息队列对接；wake 事件/消息队列接入在 M3/OQ-4
    baseTickIntervalMs: effectiveIntervalMs(store, cfg),
    // M4：目标复查排期接入精确唤醒（REQ-A7）——活跃目标的 next_check_at 早于心跳间隔时提前唤醒
    nextReminderAtMs: store.earliestNextCheckAtMs(),
  };
}

/** 自适应间隔（REQ-D2）：连续 none 轮数达到阈值 → 间隔 ×2 递增（上限 6h），否则用基础间隔 */
function effectiveIntervalMs(store: AutonomyStore, cfg: AutonomyConfigValues): number {
  const noneStreak = store.countConsecutiveNone(cfg.maxConsecutiveNoValue + 5);
  if (noneStreak < cfg.maxConsecutiveNoValue) return cfg.baseTickIntervalMs;
  const extra = noneStreak - cfg.maxConsecutiveNoValue + 1;
  const doubled = cfg.baseTickIntervalMs * 2 ** Math.min(extra, 6);
  return Math.min(doubled, 6 * 60 * 60_000);
}

/** 低频清理 tick_runs（NFR-5 独立保留策略）；失败非致命 */
function scheduleRetentionPrune(store: AutonomyStore, deps: AutonomyDeps): void {
  setTimeout(() => {
    try {
      const pruned = store.pruneTickRuns(TICK_RUNS_RETENTION_DAYS, new Date().toISOString());
      if (pruned > 0) {
        deps.logger.info(LOG_SCOPE, `清理过期 tick_runs ${pruned} 条（保留 ${TICK_RUNS_RETENTION_DAYS} 天）`);
      }
    } catch (err) {
      deps.logger.warn(LOG_SCOPE, "tick_runs 清理失败（非致命）", err);
    }
  }, 60_000).unref?.();
}
