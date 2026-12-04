/**
 * 自主模块默认配置。
 *
 * CONVENTIONS §1.3"配置归配置"与非侵入红线的折衷（design.md §13#5）：
 * 运行时可调参数集中在本文件，业务代码从配置读取；不修改共享 default-config.ts。
 * 持久化在 autonomy.db meta 表，缺失键回退本文件默认值。
 */
import type { AutonomyConfigValues } from "../../types/autonomy.types";
import {
  DEFAULT_BASE_TICK_INTERVAL_MS,
  DEFAULT_DAILY_NOTIFY_BUDGET,
  DEFAULT_MAX_CONSECUTIVE_NO_VALUE,
  DEFAULT_MAX_TICK_TURNS,
  DEFAULT_QUIET_END_HOUR,
  DEFAULT_QUIET_START_HOUR,
  DEFAULT_WATCHDOG_MS,
  FREE_PROVIDER_PREFIX,
} from "./constants";

/** 模块权威默认值（单一来源；store.ts 的 meta 缺失键一律回退这里） */
export function defaultAutonomyConfig(): AutonomyConfigValues {
  return {
    enabled: false,
    baseTickIntervalMs: DEFAULT_BASE_TICK_INTERVAL_MS,
    watchdogMs: DEFAULT_WATCHDOG_MS,
    maxTickTurns: DEFAULT_MAX_TICK_TURNS,
    maxConsecutiveNoValue: DEFAULT_MAX_CONSECUTIVE_NO_VALUE,
    dailyNotifyBudget: DEFAULT_DAILY_NOTIFY_BUDGET,
    quietStartHour: DEFAULT_QUIET_START_HOUR,
    quietEndHour: DEFAULT_QUIET_END_HOUR,
    freeProviderPrefix: FREE_PROVIDER_PREFIX,
    historyKeepTurns: 10,
  };
}

/** meta 表 JSON 键名（store.ts 读写两侧共用，避免 magic string 分散） */
export const AUTONOMY_CONFIG_META_KEY = "autonomy_config";

/** 合并用户持久化配置与默认值：仅接受合法字段，非法/缺失回退默认（防御 config.json 手改损坏） */
export function mergeAutonomyConfig(raw: Partial<AutonomyConfigValues> | null | undefined): AutonomyConfigValues {
  const base = defaultAutonomyConfig();
  if (!raw || typeof raw !== "object") return base;
  const merged: AutonomyConfigValues = { ...base };
  for (const key of Object.keys(base) as Array<keyof AutonomyConfigValues>) {
    const value = raw[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== typeof base[key]) continue;
    (merged as unknown as Record<string, unknown>)[key] = value;
  }
  // 防御性下限：间隔与预算不允许被配置成危险值（0 会打爆 provider）
  if (merged.baseTickIntervalMs < 60_000) merged.baseTickIntervalMs = 60_000;
  if (merged.watchdogMs < 30_000) merged.watchdogMs = 30_000;
  if (merged.maxTickTurns < 1) merged.maxTickTurns = 1;
  if (merged.dailyNotifyBudget < 0) merged.dailyNotifyBudget = 0;
  return merged;
}
