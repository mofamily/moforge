/**
 * 自主运行 M1 纯函数单测：调度决策 / 预算与免打扰 / 自评解析。
 * （development-plan.md §8 测试策略；vitest 仅覆盖 core）
 */
import { describe, expect, it } from "vitest";
import { computeNextWake } from "../runtime/autonomy/scheduler";
import { AutonomyBudget, dateKeyOf, isQuietHours } from "../runtime/autonomy/budget";
import { parseTickVerdict } from "../runtime/autonomy/tick-lane";
import { defaultAutonomyConfig, mergeAutonomyConfig } from "../runtime/autonomy/config";

describe("computeNextWake（调度决策）", () => {
  const base = { queueDepth: 0, baseTickIntervalMs: 20 * 60_000, nextReminderAtMs: null };

  it("开关关闭 → 不排程", () => {
    expect(computeNextWake(1000, { ...base, enabled: false })).toBeNull();
  });

  it("有待处理消息 → 0ms 立即（REQ-A2）", () => {
    const d = computeNextWake(1000, { ...base, enabled: true, queueDepth: 1 });
    expect(d).toEqual({ atMs: 1000, reason: "pending message" });
  });

  it("空闲 → 基础间隔（REQ-A1）", () => {
    const d = computeNextWake(1000, { ...base, enabled: true });
    expect(d?.atMs).toBe(1000 + 20 * 60_000);
    expect(d?.reason).toBe("idle heartbeat");
  });

  it("下一个提醒早于间隔 → 精确唤醒（REQ-A7）", () => {
    const d = computeNextWake(1000, { ...base, enabled: true, nextReminderAtMs: 1000 + 60_000 });
    expect(d?.atMs).toBe(1000 + 60_000);
    expect(d?.reason).toBe("reminder due");
  });
});

describe("AutonomyBudget（REQ-F3/F4）", () => {
  const cfg = { ...defaultAutonomyConfig() };
  const morning = new Date("2026-11-22T10:00:00");
  const night = new Date("2026-11-22T23:30:00");

  it("免打扰时段判定（默认 23→8，跨午夜）", () => {
    expect(isQuietHours(morning, cfg)).toBe(false);
    expect(isQuietHours(night, cfg)).toBe(true);
    expect(isQuietHours(new Date("2026-11-23T07:59:00"), cfg)).toBe(true);
  });

  it("预算耗尽 → shouldDowngrade（REQ-F4）", () => {
    const b = new AutonomyBudget({ ...cfg, dailyNotifyBudget: 2 }, morning);
    expect(b.canNotify(morning)).toBe(true);
    b.consume(morning);
    b.consume(morning);
    expect(b.canNotify(morning)).toBe(false);
    expect(b.shouldDowngrade(morning)).toBe(true);
  });

  it("跨日重置（惰性）", () => {
    const b = new AutonomyBudget({ ...cfg, dailyNotifyBudget: 1 }, morning);
    b.consume(morning);
    const nextDay = new Date("2026-11-23T10:00:00");
    expect(b.canNotify(nextDay)).toBe(true);
  });

  it("dateKeyOf 本地日期键", () => {
    expect(dateKeyOf(new Date(2026, 10, 22))).toBe("2026-11-22");
  });
});

describe("parseTickVerdict（REQ-D1：缺失/畸形一律 none）", () => {
  it("正常解析", () => {
    const v = parseTickVerdict("做了点事<!--tick-verdict {\"value\":\"high\",\"reason\":\"整理了记忆\"}-->");
    expect(v).toEqual({ value: "high", reason: "整理了记忆" });
  });

  it("无标记 → none", () => {
    expect(parseTickVerdict("普通文本").value).toBe("none");
  });

  it("畸形 JSON → none", () => {
    expect(parseTickVerdict("<!--tick-verdict {bad json}-->").value).toBe("none");
  });

  it("非法 value 归一为 none", () => {
    expect(parseTickVerdict('<!--tick-verdict {"value":"huge","reason":"x"}-->').value).toBe("none");
  });
});

describe("mergeAutonomyConfig（防御性配置合并）", () => {
  it("缺失/损坏 → 全默认", () => {
    expect(mergeAutonomyConfig(null)).toEqual(defaultAutonomyConfig());
    expect(mergeAutonomyConfig(undefined)).toEqual(defaultAutonomyConfig());
  });

  it("类型不符的字段被拒（回退默认）", () => {
    const merged = mergeAutonomyConfig({ baseTickIntervalMs: "abc" as unknown as number });
    expect(merged.baseTickIntervalMs).toBe(defaultAutonomyConfig().baseTickIntervalMs);
  });

  it("危险值被夹紧（0 间隔会打爆 provider）", () => {
    const merged = mergeAutonomyConfig({ baseTickIntervalMs: 0, dailyNotifyBudget: -5 });
    expect(merged.baseTickIntervalMs).toBeGreaterThanOrEqual(60_000);
    expect(merged.dailyNotifyBudget).toBe(0);
  });
});
