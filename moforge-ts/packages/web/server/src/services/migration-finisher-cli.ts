/**
 * launcher 调用的迁移进程外 CLI（v3 §14.4，v4 拆分 B/C 两阶段）。
 * 刻意不 import @moforge/core：此时 server 已退出，只需纯 fs 操作。
 *
 *   node migration-finisher-cli.ts prepare  → 阶段 B：校验目标并标记 awaitCleanup，不删源
 *   node migration-finisher-cli.ts finish   → 阶段 C：新进程启动后清理源目录
 *
 * 成功退出 0，失败退出 1；结果/标记写入 bootstrap 同目录的 moforge.migration-*.json。
 */
import { finishMigration, prepareMigrationRestart, type MigrationStepResult } from "./data-dir-migration.js";

const mode = process.argv[2] === "prepare" ? "prepare" : "finish";
const result: MigrationStepResult = mode === "prepare"
  ? prepareMigrationRestart()
  : finishMigration();

console.log(
  `[moforge] 迁移${mode === "prepare" ? "阶段 B（准备重启）" : "阶段 C（重启后清理）"}：` +
  `${result.ok ? (result.skipped ? "无需处理" : "完成") : `失败：${result.error}`}`,
);
process.exit(result.ok ? 0 : 1);
