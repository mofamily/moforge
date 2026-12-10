/**
 * 自主运行 M1 纯函数单测：调度决策 / 预算与免打扰 / 自评解析。
 * （development-plan.md §8 测试策略；vitest 仅覆盖 core）
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeNextWake } from "../runtime/autonomy/scheduler";
import { AutonomyBudget, dateKeyOf, isQuietHours } from "../runtime/autonomy/budget";
import { parseTickVerdict } from "../runtime/autonomy/tick-lane";
import { defaultAutonomyConfig, mergeAutonomyConfig } from "../runtime/autonomy/config";
import { AutonomyStore } from "../runtime/autonomy/store";
import type { GoalRecord } from "../types/autonomy.types";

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
    expect(v).toEqual({ value: "high", reason: "整理了记忆", goal: undefined });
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

  it("goal 评估合法 → 带回（M4）", () => {
    const v = parseTickVerdict('<!--tick-verdict {"value":"high","reason":"核查","goal":{"id":"goal_a","progress":"读完了","done":false,"nextCheckMinutes":30}}-->');
    expect(v.goal).toEqual({ id: "goal_a", progress: "读完了", done: false, nextCheckMinutes: 30 });
  });

  it("goal id 缺失 / 非对象 → 整体丢弃，verdict 不受影响（M4）", () => {
    const noId = parseTickVerdict('<!--tick-verdict {"value":"low","reason":"x","goal":{"progress":"y"}}-->');
    expect(noId.value).toBe("low");
    expect(noId.goal).toBeUndefined();
    const junk = parseTickVerdict('<!--tick-verdict {"value":"low","reason":"x","goal":"goal_a"}-->');
    expect(junk.value).toBe("low");
    expect(junk.goal).toBeUndefined();
  });

  it("goal nextCheckMinutes 越界钳制为 null、done 仅认 true（M4）", () => {
    const v = parseTickVerdict('<!--tick-verdict {"value":"none","reason":"x","goal":{"id":"g","done":1,"nextCheckMinutes":99999}}-->');
    expect(v.goal).toEqual({ id: "g", progress: "", done: false, nextCheckMinutes: null });
  });
});

describe("AutonomyStore goals（M4 生命周期：创建 → 回写 → 收口）", () => {
  const dbFile = join(mkdtempSync(join(tmpdir(), "moforge-autonomy-")), "autonomy.db");

  function goal(id: string, statement = "跟进某个目标"): GoalRecord {
    const now = new Date().toISOString();
    return {
      id, statement, origin: "user", successCriteria: "有可见产出", status: "active",
      nextCheckAt: null, progressLog: "", createdAt: now, updatedAt: now,
    };
  }

  it("创建 → 活跃清单带 id（回写寻址）→ 进展/排期回写 → done 收口", () => {
    const store = new AutonomyStore(dbFile);
    try {
      store.insertGoal(goal("goal_a"));
      store.insertGoal(goal("goal_b", "另一个目标"));
      expect(store.activeGoalsForTick().map((g) => g.id)).toEqual(["goal_a", "goal_b"]);

      // 进展 + 排期回写（tick 场景）
      expect(store.updateGoal("goal_a", {
        progressAppend: "\n[2026-12-08 12:00:00] 读完文档",
        nextCheckAt: new Date("2026-12-08T13:00:00").toISOString(),
      })).toBe(true);
      expect(store.listGoals("active")[0].progressLog).toContain("读完文档");
      expect(store.earliestNextCheckAtMs()).toBe(new Date("2026-12-08T13:00:00").getTime());

      // done 收口：不再参与排期与活跃清单
      store.updateGoal("goal_a", { status: "done" });
      expect(store.activeGoalsForTick().map((g) => g.id)).toEqual(["goal_b"]);
      expect(store.earliestNextCheckAtMs()).toBeNull();

      // 不存在的 id → false；缺省 patch 不动任何字段
      expect(store.updateGoal("ghost", { status: "done" })).toBe(false);
      const before = store.listGoals().find((g) => g.id === "goal_b");
      store.updateGoal("goal_b", {});
      expect(store.listGoals().find((g) => g.id === "goal_b")?.statement).toBe(before?.statement);
    } finally {
      store.close();
    }
  });

  it("earliestNextCheckAtMs 只看 active 且排期的目标", () => {
    const store = new AutonomyStore(join(mkdtempSync(join(tmpdir(), "moforge-autonomy-")), "autonomy.db"));
    try {
      expect(store.earliestNextCheckAtMs()).toBeNull();
      store.insertGoal({ ...goal("goal_c"), nextCheckAt: new Date("2026-12-08T14:00:00").toISOString() });
      store.insertGoal({ ...goal("goal_d"), nextCheckAt: new Date("2026-12-08T09:00:00").toISOString(), status: "paused" });
      // paused 的更早排期不参与（只取 active）
      expect(store.earliestNextCheckAtMs()).toBe(new Date("2026-12-08T14:00:00").getTime());
    } finally {
      store.close();
    }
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
