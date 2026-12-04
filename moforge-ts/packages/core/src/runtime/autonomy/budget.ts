/**
 * 自主预算与免打扰策略（REQ-F3/F4；E 边界域的单一出口）。
 *
 * 纯函数 + 极小状态类；所有自主输出路由必须经过这里（design.md §11：
 * "budget.ts 纯函数集中实现，所有输出路由必须过它——单一出口"）。
 */
import type { AutonomyConfigValues, BudgetState } from "../../types/autonomy.types";

/** 当日日期键（跨日重置预算的依据），本地时区 */
export function dateKeyOf(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * 免打扰判定（REQ-F3）：[quietStartHour, quietEndHour) 半开区间，支持跨午夜。
 * 默认 23:00 → 次日 08:00。
 */
export function isQuietHours(now: Date, cfg: Pick<AutonomyConfigValues, "quietStartHour" | "quietEndHour">): boolean {
  const { quietStartHour, quietEndHour } = cfg;
  if (quietStartHour === quietEndHour) return false; // 相等视为关闭免打扰
  const h = now.getHours();
  if (quietStartHour < quietEndHour) {
    return h >= quietStartHour && h < quietEndHour;
  }
  // 跨午夜：如 23→8，即 [23,24) ∪ [0,8)
  return h >= quietStartHour || h < quietEndHour;
}

export function createBudgetState(now: Date, cfg: Pick<AutonomyConfigValues, "dailyNotifyBudget">): BudgetState {
  return {
    dateKey: dateKeyOf(now),
    usedToday: 0,
    budget: cfg.dailyNotifyBudget,
    quietHours: false,
  };
}

/**
 * 预算守门员：自主模块所有"触达用户"的输出必须先过 canNotify()，通过后 consume()。
 * 免打扰时段内直接拒绝（REQ-F3：夜间心跳照常但通知降级为仅记录）。
 */
export class AutonomyBudget {
  private state: BudgetState;

  constructor(
    private readonly cfg: Pick<AutonomyConfigValues, "dailyNotifyBudget" | "quietStartHour" | "quietEndHour">,
    now: Date = new Date(),
  ) {
    this.state = createBudgetState(now, cfg);
  }

  /** 跨日重置（惰性触发，无需定时器） */
  private rollIfNeeded(now: Date): void {
    const key = dateKeyOf(now);
    if (this.state.dateKey !== key) {
      this.state = createBudgetState(now, this.cfg);
    }
  }

  canNotify(now: Date = new Date()): boolean {
    this.rollIfNeeded(now);
    if (isQuietHours(now, this.cfg)) return false;
    return this.state.usedToday < this.state.budget;
  }

  consume(now: Date = new Date()): void {
    this.rollIfNeeded(now);
    this.state.usedToday += 1;
  }

  /** 通知降级判定：预算耗尽或免打扰时段内，调用方应把 notify 降级为仅记录（REQ-F4） */
  shouldDowngrade(now: Date = new Date()): boolean {
    this.rollIfNeeded(now);
    return !this.canNotify(now);
  }

  snapshot(now: Date = new Date()): BudgetState {
    this.rollIfNeeded(now);
    return { ...this.state, quietHours: isQuietHours(now, this.cfg) };
  }
}
