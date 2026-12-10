/**
 * 自主模块持久化层：独立 autonomy.db（design.md §2.2 数据隔离）。
 *
 * 与 sessions.db 物理隔离的理由：① 不触碰 session-manager 的迁移机制（非侵入）；
 * ② 不与其争抢写锁；③ 整个模块删库即摘除。列名 snake_case 仅出现在 SQL/行映射边界
 * （CONVENTIONS §2.6），对外一律 camelCase TS 类型（types/autonomy.types.ts）。
 */
import { randomUUID } from "crypto";
import Database from "better-sqlite3";
import { dataPath } from "../../config/data-dir";
import type {
  AutonomyConfigValues,
  GoalRecord,
  SensorEventRecord,
  SensorRecord,
  StrategyNoteRecord,
  TickRunRecord,
} from "../../types/autonomy.types";
import { AUTONOMY_DB_FILE } from "./constants";
import { AUTONOMY_CONFIG_META_KEY, mergeAutonomyConfig } from "./config";

/** 简单版本化迁移：每条迁移幂等（CREATE TABLE IF NOT EXISTS），升版即追加数组项 */
const MIGRATIONS: Array<{ version: number; sql: string }> = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tick_runs (
        id             TEXT PRIMARY KEY,
        started_at     TEXT NOT NULL,
        finished_at    TEXT,
        reason         TEXT NOT NULL,
        provider_id    TEXT,
        model          TEXT,
        turns          INTEGER NOT NULL DEFAULT 0,
        tool_calls     INTEGER NOT NULL DEFAULT 0,
        verdict_value  TEXT NOT NULL DEFAULT 'none',
        verdict_reason TEXT NOT NULL DEFAULT '',
        note           TEXT NOT NULL DEFAULT '',
        duration_ms    INTEGER NOT NULL DEFAULT 0,
        status         TEXT NOT NULL DEFAULT 'ok'
      );
      CREATE INDEX IF NOT EXISTS idx_tick_runs_started ON tick_runs(started_at DESC);
      CREATE TABLE IF NOT EXISTS goals (
        id               TEXT PRIMARY KEY,
        statement        TEXT NOT NULL,
        origin           TEXT NOT NULL DEFAULT 'user',
        success_criteria TEXT NOT NULL DEFAULT '',
        status           TEXT NOT NULL DEFAULT 'active',
        next_check_at    TEXT,
        progress_log     TEXT NOT NULL DEFAULT '',
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sensors (
        id              TEXT PRIMARY KEY,
        kind            TEXT NOT NULL,
        config_json     TEXT NOT NULL DEFAULT '{}',
        poll_interval_ms INTEGER NOT NULL DEFAULT 300000,
        last_state_json TEXT,
        last_checked_at TEXT,
        fail_count      INTEGER NOT NULL DEFAULT 0,
        status          TEXT NOT NULL DEFAULT 'active',
        created_at      TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sensor_events (
        id          TEXT PRIMARY KEY,
        sensor_id   TEXT NOT NULL,
        detected_at TEXT NOT NULL,
        summary     TEXT NOT NULL,
        diff        TEXT NOT NULL DEFAULT '',
        action      TEXT NOT NULL DEFAULT 'record',
        importance  INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS strategy_notes (
        id             TEXT PRIMARY KEY,
        week           TEXT NOT NULL,
        content        TEXT NOT NULL,
        proposals_json TEXT NOT NULL DEFAULT '[]',
        created_at     TEXT NOT NULL
      );
    `,
  },
];

/** 行映射：SQL snake_case → TS camelCase（仅持久化边界允许 snake_case） */
function mapTickRunRow(row: any): TickRunRecord {
  return {
    id: row.id,
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? null,
    reason: row.reason,
    providerId: row.provider_id ?? null,
    model: row.model ?? null,
    turns: row.turns ?? 0,
    toolCalls: row.tool_calls ?? 0,
    verdictValue: row.verdict_value ?? "none",
    verdictReason: row.verdict_reason ?? "",
    note: row.note ?? "",
    durationMs: row.duration_ms ?? 0,
    status: row.status ?? "ok",
  };
}

function mapGoalRow(row: any): GoalRecord {
  return {
    id: row.id,
    statement: row.statement,
    origin: row.origin === "self" ? "self" : "user",
    successCriteria: row.success_criteria ?? "",
    status: row.status ?? "active",
    nextCheckAt: row.next_check_at ?? null,
    progressLog: row.progress_log ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSensorRow(row: any): SensorRecord {
  return {
    id: row.id,
    kind: row.kind,
    configJson: row.config_json ?? "{}",
    pollIntervalMs: row.poll_interval_ms ?? 300000,
    lastStateJson: row.last_state_json ?? null,
    lastCheckedAt: row.last_checked_at ?? null,
    failCount: row.fail_count ?? 0,
    status: row.status === "paused" ? "paused" : "active",
    createdAt: row.created_at,
  };
}

function mapSensorEventRow(row: any): SensorEventRecord {
  return {
    id: row.id,
    sensorId: row.sensor_id,
    detectedAt: row.detected_at,
    summary: row.summary,
    diff: row.diff ?? "",
    action: row.action ?? "record",
    importance: row.importance ?? 0,
  };
}

function mapStrategyNoteRow(row: any): StrategyNoteRecord {
  return {
    id: row.id,
    week: row.week,
    content: row.content,
    proposalsJson: row.proposals_json ?? "[]",
    createdAt: row.created_at,
  };
}

export class AutonomyStore {
  private db: Database.Database;

  constructor(dbFile?: string) {
    this.db = new Database(dbFile ?? dataPath(AUTONOMY_DB_FILE));
    this.db.pragma("journal_mode = WAL");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
      | { value: string }
      | undefined;
    const current = row ? Number(row.value) : 0;
    for (const m of MIGRATIONS) {
      if (m.version <= current) continue;
      this.db.exec(m.sql);
      this.db
        .prepare(
          `INSERT INTO meta (key, value) VALUES ('schema_version', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        )
        .run(String(m.version));
    }
  }

  close(): void {
    this.db.close();
  }

  // ---------- meta / 配置 ----------

  getMeta(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  /** 读取模块配置：meta 缺失/损坏一律回退默认值（config.ts 单一权威） */
  loadConfig(): AutonomyConfigValues {
    const raw = this.getMeta(AUTONOMY_CONFIG_META_KEY);
    if (!raw) return mergeAutonomyConfig(null);
    try {
      return mergeAutonomyConfig(JSON.parse(raw));
    } catch {
      // 配置 JSON 损坏：按默认值继续（non-fatal，已由 mergeAutonomyConfig 兜底）
      return mergeAutonomyConfig(null);
    }
  }

  saveConfig(cfg: AutonomyConfigValues): void {
    this.setMeta(AUTONOMY_CONFIG_META_KEY, JSON.stringify(cfg));
  }

  // ---------- tick_runs ----------

  insertTickRun(rec: TickRunRecord): void {
    this.db
      .prepare(
        `INSERT INTO tick_runs (id, started_at, finished_at, reason, provider_id, model, turns, tool_calls,
                                verdict_value, verdict_reason, note, duration_ms, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rec.id,
        rec.startedAt,
        rec.finishedAt,
        rec.reason,
        rec.providerId,
        rec.model,
        rec.turns,
        rec.toolCalls,
        rec.verdictValue,
        rec.verdictReason,
        rec.note,
        rec.durationMs,
        rec.status,
      );
  }

  listTickRuns(limit = 50): TickRunRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM tick_runs ORDER BY started_at DESC, rowid DESC LIMIT ?")
      .all(Math.max(1, Math.min(500, limit))) as any[];
    return rows.map(mapTickRunRow);
  }

  /** 最近 N 轮的 none 自评计数（REQ-D2 自适应间隔的依据） */
  countConsecutiveNone(maxScan = 50): number {
    const rows = this.db
      .prepare("SELECT verdict_value FROM tick_runs ORDER BY started_at DESC, rowid DESC LIMIT ?")
      .all(maxScan) as Array<{ verdict_value: string }>;
    let count = 0;
    for (const r of rows) {
      if (r.verdict_value !== "none") break;
      count += 1;
    }
    return count;
  }

  /** 近期心跳备注（注入下一轮上下文，防重复劳动；NFR-6） */
  recentTickNotes(limit = 3): string[] {
    const rows = this.db
      .prepare(
        `SELECT note, verdict_reason, status, finished_at FROM tick_runs
         WHERE status = 'ok' ORDER BY started_at DESC, rowid DESC LIMIT ?`,
      )
      .all(limit) as any[];
    return rows.map((r) => `[${String(r.finished_at ?? "").slice(5, 16)}] ${r.note || r.verdict_reason || "（沉默）"}`);
  }

  /** 清理过期心跳记录（NFR-5：独立保留策略 90 天；由调度器低频调用） */
  pruneTickRuns(retentionDays: number, nowIso: string): number {
    const info = this.db
      .prepare("DELETE FROM tick_runs WHERE started_at < ?")
      .run(new Date(Date.now() - retentionDays * 86_400_000).toISOString());
    return info.changes;
  }

  // ---------- goals（M4 启用：创建 → 心跳核查回写 → 收口） ----------

  insertGoal(rec: GoalRecord): void {
    this.db
      .prepare(
        `INSERT INTO goals (id, statement, origin, success_criteria, status, next_check_at, progress_log, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rec.id,
        rec.statement,
        rec.origin,
        rec.successCriteria,
        rec.status,
        rec.nextCheckAt,
        rec.progressLog,
        rec.createdAt,
        rec.updatedAt,
      );
  }

  listGoals(status?: GoalRecord["status"]): GoalRecord[] {
    const rows = status
      ? (this.db.prepare("SELECT * FROM goals WHERE status = ? ORDER BY created_at DESC").all(status) as any[])
      : (this.db.prepare("SELECT * FROM goals ORDER BY created_at DESC").all() as any[]);
    return rows.map(mapGoalRow);
  }

  /**
   * 目标更新（M4 单一入口）：状态切换 / 进展追加 / 复查排期。
   * patch 里缺省的字段不动（nextCheckAt: null = 不改，不表示清空）；
   * 目标不存在返回 false（tick 回写与 admin 操作据此区分命中与否）。
   */
  updateGoal(id: string, patch: { status?: GoalRecord["status"]; progressAppend?: string; nextCheckAt?: string | null }): boolean {
    const nowIso = new Date().toISOString();
    const progressAppend = patch.progressAppend ?? "";
    const info = this.db
      .prepare(
        `UPDATE goals SET
           status        = COALESCE(?, status),
           next_check_at = COALESCE(?, next_check_at),
           updated_at    = ?,
           progress_log  = CASE WHEN ? = '' THEN progress_log ELSE progress_log || ? END
         WHERE id = ?`,
      )
      .run(patch.status ?? null, patch.nextCheckAt ?? null, nowIso, progressAppend, progressAppend, id);
    return info.changes > 0;
  }

  /** 活跃目标（M4 心跳注入 + 回写寻址）：带 id——模型按 id 汇报进展，回写按 id 命中，防幻觉改写 */
  activeGoalsForTick(limit = 10): Array<{ id: string; statement: string; progressLog: string }> {
    const rows = this.db
      .prepare(`SELECT id, statement, progress_log FROM goals WHERE status = 'active' ORDER BY created_at LIMIT ?`)
      .all(limit) as any[];
    return rows.map((r) => ({ id: r.id, statement: r.statement, progressLog: r.progress_log ?? "" }));
  }

  /** 最早的目标复查时刻（M4 调度接入 REQ-A7）：active 且排了 next_check_at 的最小值；无排期返回 null */
  earliestNextCheckAtMs(): number | null {
    const row = this.db
      .prepare(`SELECT MIN(next_check_at) AS next FROM goals WHERE status = 'active' AND next_check_at IS NOT NULL`)
      .get() as { next: string | null };
    if (!row?.next) return null;
    const ms = new Date(row.next).getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  // ---------- sensors / sensor_events（M3 启用，M1 先建表） ----------

  insertSensor(rec: SensorRecord): void {
    this.db
      .prepare(
        `INSERT INTO sensors (id, kind, config_json, poll_interval_ms, last_state_json, last_checked_at, fail_count, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rec.id,
        rec.kind,
        rec.configJson,
        rec.pollIntervalMs,
        rec.lastStateJson,
        rec.lastCheckedAt,
        rec.failCount,
        rec.status,
        rec.createdAt,
      );
  }

  listSensors(): SensorRecord[] {
    return (this.db.prepare("SELECT * FROM sensors ORDER BY created_at").all() as any[]).map(mapSensorRow);
  }

  insertSensorEvent(rec: SensorEventRecord): void {
    this.db
      .prepare(
        `INSERT INTO sensor_events (id, sensor_id, detected_at, summary, diff, action, importance)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(rec.id, rec.sensorId, rec.detectedAt, rec.summary, rec.diff, rec.action, rec.importance);
  }

  // ---------- strategy_notes（M5 启用，M1 先建表） ----------

  insertStrategyNote(rec: StrategyNoteRecord): void {
    this.db
      .prepare(
        `INSERT INTO strategy_notes (id, week, content, proposals_json, created_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(rec.id, rec.week, rec.content, rec.proposalsJson, rec.createdAt);
  }

  latestStrategyNote(): StrategyNoteRecord | null {
    const row = this.db
      .prepare("SELECT * FROM strategy_notes ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get() as any;
    return row ? mapStrategyNoteRow(row) : null;
  }

  /** 统一 ID 生成：跟随 session-manager 既有惯例（crypto.randomUUID，CONVENTIONS §2.7） */
  newId(): string {
    return `auto_${randomUUID()}`;
  }
}
