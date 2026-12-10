/**
 * 数据目录迁移事务（v3 §14.3 / §14.4，v4 修订）
 *
 * 职责边界：所有 fs 操作只在本模块（Node 进程）执行，浏览器端仅做状态机与 UI。
 * Web 形态分三阶段：
 *   A（本模块 stage）：预检 → 备份 → 复制到目标 → 写 bootstrap → 写 marker → server 退出(76)
 *   B（launcher 进程外 prepare）：校验目标 → marker 改为 awaitCleanup → 重启 server
 *   C（新进程启动后 finish）：确认当前数据目录就是目标 → 删除源目录 → 写结果
 *
 * 原因：server 自身持有 sessions.db（better-sqlite3 单例，无 close()），不能搬自己的库；
 * 用户进一步要求“重启成功后再删源”，所以 B 阶段只切配置、不删任何文件。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** services → src → server → web：包根（编译后 services → dist → server → web 同样成立） */
export const WEB_ROOT = path.resolve(HERE, "../../..");
/** #20：迁移备份统一放在安装根（Web=包根）下的 backup/<日期时间戳>/，不再是新数据目录内的 migration-backup-* */
export function backupRoot(): string {
  return path.join(WEB_ROOT, "backup");
}
/** 日期时间戳文件夹名：YYYY-MM-DD_HH-mm-ss，同日多次迁移不覆盖 */
function backupStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}
export const MIGRATION_EXIT_CODE = 76;

export interface MigrationPlan {
  sourcePath: string;
  targetPath: string;
  backupPath: string;
  sourceFileCount: number;
  crossDrive: boolean;
  bootstrapFile: string;
  markerPath: string;
  resultPath: string;
}

export interface MigrationState {
  /** stageB=阶段 A 刚写完；awaitCleanup=已重启、等待/执行源目录清理 */
  phase: "stageB" | "awaitCleanup";
  sourcePath: string;
  targetPath: string;
  backupPath: string;
  sourceFileCount: number;
  bootstrapFile: string;
  /** 迁移前的 bootstrap 原文，回滚时原样写回 */
  previousBootstrap: string | null;
  startedAt: string;
  preparedAt?: string;
}

export interface MigrationResult {
  ok: boolean;
  error?: string;
  finishedAt: string;
}

export interface MigrationStepResult {
  ok: boolean;
  error?: string;
  skipped?: boolean;
  targetPath?: string;
}

export function bootstrapFilePath(): string {
  return process.env.MOFORGE_BOOTSTRAP?.trim()
    ? path.resolve(process.env.MOFORGE_BOOTSTRAP)
    : path.join(WEB_ROOT, "moforge.data-dir.json");
}

function statePaths(bootstrapFile: string): { markerPath: string; resultPath: string } {
  const dir = path.dirname(bootstrapFile);
  return {
    markerPath: path.join(dir, "moforge.migration-state.json"),
    resultPath: path.join(dir, "moforge.migration-result.json"),
  };
}

function writeResult(result: MigrationResult): MigrationResult {
  const resultPath = statePaths(bootstrapFilePath()).resultPath;
  fs.mkdirSync(path.dirname(resultPath), { recursive: true });
  fs.writeFileSync(resultPath, JSON.stringify(result, null, 2) + "\n", "utf8");
  return result;
}

export function readMigrationResult(): MigrationResult | null {
  try {
    return JSON.parse(fs.readFileSync(statePaths(bootstrapFilePath()).resultPath, "utf8")) as MigrationResult;
  } catch {
    return null;
  }
}

export function clearMigrationResult(): void {
  try { fs.rmSync(statePaths(bootstrapFilePath()).resultPath, { force: true }); } catch { /* ignore */ }
}

function readMigrationState(): MigrationState | null {
  try {
    const state = JSON.parse(fs.readFileSync(statePaths(bootstrapFilePath()).markerPath, "utf8")) as MigrationState;
    if (!state || (state.phase !== "stageB" && state.phase !== "awaitCleanup")) return null;
    return state;
  } catch {
    return null;
  }
}

function writeMigrationState(state: MigrationState): void {
  fs.mkdirSync(path.dirname(statePaths(bootstrapFilePath()).markerPath), { recursive: true });
  fs.writeFileSync(statePaths(bootstrapFilePath()).markerPath, JSON.stringify(state, null, 2) + "\n", "utf8");
}

function isInside(child: string, parent: string): boolean {
  const c = path.resolve(child).toLowerCase();
  const p = path.resolve(parent).toLowerCase();
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep);
}

/** 统计文件数；skipPath 用于排除“备份目录”，避免备份文件掩盖复制不完整 */
function countFiles(dir: string, skipPath?: string): number {
  let count = 0;
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (skipPath && isInside(full, skipPath)) continue;
      if (entry.isDirectory()) walk(full);
      else count += 1;
    }
  };
  walk(dir);
  return count;
}

function normalizeUserName(): string {
  const name = process.platform === "win32"
    ? (process.env.USERNAME || process.env.USER)
    : (process.env.USER || process.env.LOGNAME);
  return name?.trim() || "default";
}

/** 预检：绝不把源放进目标里（或反过来），否则清理阶段会自毁 */
export function prepareMigration(input: {
  sourcePath: string;
  root: string;
  perUser: boolean;
}): MigrationPlan {
  const sourcePath = path.resolve(String(input.sourcePath || "").trim());
  const root = path.resolve(String(input.root || "").trim());
  if (!sourcePath || !fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isDirectory()) {
    throw new Error("源目录不存在或不是目录");
  }
  if (!root || !path.isAbsolute(root)) throw new Error("目标根目录必须是绝对路径");
  const targetPath = input.perUser ? path.join(root, normalizeUserName()) : root;
  if (isInside(targetPath, sourcePath)) throw new Error("目标目录不能位于源目录内部");
  if (isInside(sourcePath, targetPath)) throw new Error("源目录不能位于目标目录内部");
  // #20：备份根（安装根/backup）不能在源或目标内部，否则删源会误删备份、目标文件数校验会把备份算进去。
  const bkRoot = backupRoot();
  if (isInside(bkRoot, sourcePath) || isInside(bkRoot, targetPath)) {
    throw new Error("备份目录不能位于源目录或目标目录内部，请把数据目录选在程序安装目录之外");
  }
  try {
    // 目标根目录可能尚未创建（用户新建文件夹场景）：向上找最近的存在目录做可写校验
    let probe = root;
    while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
    fs.accessSync(probe, fs.constants.W_OK);
  } catch {
    throw new Error(`目标根目录不可写：${root}`);
  }
  if (fs.existsSync(targetPath) && fs.readdirSync(targetPath).length > 0) {
    throw new Error(`目标目录已存在且非空：${targetPath}`);
  }

  const bootstrapFile = bootstrapFilePath();
  // #20：备份改到安装根 backup/<日期时间戳>/<源目录名>，与数据目录解耦，删源目录绝不波及备份。
  const backupPath = path.join(backupRoot(), backupStamp(), path.basename(sourcePath));
  const crossDrive = path.parse(sourcePath).root.toLowerCase() !== path.parse(targetPath).root.toLowerCase();
  return {
    sourcePath,
    targetPath,
    backupPath,
    sourceFileCount: countFiles(sourcePath),
    crossDrive,
    bootstrapFile,
    ...statePaths(bootstrapFile),
  };
}

/**
 * 阶段 A：备份 + 复制到目标 + 写 bootstrap + 写 marker。
 * 源目录**不删除**，即使这一步失败也还有完整源与备份。
 */
export function stageMigration(
  plan: MigrationPlan,
  bootstrap: { version: 1; mode: "home" | "install" | "custom"; root?: string; perUser: boolean; createdAt: string },
): void {
  fs.mkdirSync(path.dirname(plan.backupPath), { recursive: true });
  fs.cpSync(plan.sourcePath, plan.backupPath, { recursive: true, force: true });
  fs.mkdirSync(plan.targetPath, { recursive: true });
  fs.cpSync(plan.sourcePath, plan.targetPath, { recursive: true, force: true });

  const copied = countFiles(plan.targetPath, plan.backupPath);
  if (copied < plan.sourceFileCount) {
    throw new Error(`复制校验失败：源 ${plan.sourceFileCount} 个文件，目标 ${copied} 个，已保留源目录`);
  }

  // 必须在写新 bootstrap 之前读旧值；否则回滚会把“新配置”当“迁移前配置”写回。
  let previousBootstrap: string | null = null;
  try {
    if (fs.existsSync(plan.bootstrapFile)) previousBootstrap = fs.readFileSync(plan.bootstrapFile, "utf8");
  } catch { /* ignore */ }

  fs.mkdirSync(path.dirname(plan.bootstrapFile), { recursive: true });
  fs.writeFileSync(plan.bootstrapFile, JSON.stringify(bootstrap, null, 2) + "\n", "utf8");

  const state: MigrationState = {
    phase: "stageB",
    sourcePath: plan.sourcePath,
    targetPath: plan.targetPath,
    backupPath: plan.backupPath,
    sourceFileCount: plan.sourceFileCount,
    bootstrapFile: plan.bootstrapFile,
    previousBootstrap,
    startedAt: new Date().toISOString(),
  };
  writeMigrationState(state);
  clearMigrationResult();
}

/** 阶段 B：launcher 在 server 退出后调用；只校验并标记可清理，绝不删源 */
export function prepareMigrationRestart(): MigrationStepResult {
  const state = readMigrationState();
  if (!state) return { ok: true, skipped: true };
  try {
    if (state.phase === "awaitCleanup") return { ok: true, skipped: true, targetPath: state.targetPath };
    if (state.phase !== "stageB") throw new Error(`未知迁移阶段：${state.phase}`);
    if (!fs.existsSync(state.targetPath)) throw new Error(`目标目录不存在：${state.targetPath}`);
    const copied = countFiles(state.targetPath, state.backupPath);
    if (copied < state.sourceFileCount) {
      throw new Error(`文件数校验失败：源 ${state.sourceFileCount}，目标 ${copied}，已保留源目录`);
    }
    writeMigrationState({ ...state, phase: "awaitCleanup", preparedAt: new Date().toISOString() });
    return { ok: true, targetPath: state.targetPath };
  } catch (error) {
    return { ok: false, error: String(error instanceof Error ? error.message : error) };
  }
}

/** 给薄入口用：bootstrap 指向的迁移目标是否完整；不完整就强制回引导 */
export function migrationTargetStatus(): MigrationStepResult {
  const state = readMigrationState();
  if (!state) return { ok: true };
  if (!fs.existsSync(state.targetPath)) {
    return { ok: false, error: `迁移目标不存在：${state.targetPath}`, targetPath: state.targetPath };
  }
  try {
    const copied = countFiles(state.targetPath, state.backupPath);
    if (copied < state.sourceFileCount) {
      return {
        ok: false,
        error: `迁移目标文件数不完整：源 ${state.sourceFileCount}，目标 ${copied}`,
        targetPath: state.targetPath,
      };
    }
  } catch (error) {
    return { ok: false, error: String(error), targetPath: state.targetPath };
  }
  return { ok: true, targetPath: state.targetPath };
}

/**
 * 阶段 C：新进程已经用新数据目录启动后调用；只有确认当前目录就是目标才删源。
 * 幂等：没有 marker 或旧目录已不存在都返回成功。
 */
export function finishMigration(): MigrationResult {
  const state = readMigrationState();
  if (!state) {
    // 无 marker = 无需清理；顺手清掉上一次遗留的结果，避免引导页误报旧错误
    try { fs.rmSync(statePaths(bootstrapFilePath()).resultPath, { force: true }); } catch { /* ignore */ }
    return { ok: true, finishedAt: new Date().toISOString() };
  }
  try {
    if (!fs.existsSync(state.targetPath)) throw new Error(`目标目录不存在：${state.targetPath}`);
    const copied = countFiles(state.targetPath, state.backupPath);
    if (copied < state.sourceFileCount) {
      throw new Error(`文件数校验失败：源 ${state.sourceFileCount}，目标 ${copied}，已保留源目录`);
    }
    const active = (process.env.MOFORGE_DATA_DIR || process.env.MOFANG_DATA_DIR || "").trim();
    if (!active) throw new Error("当前进程未注入数据目录，拒绝清理源目录");
    if (path.resolve(active) !== path.resolve(state.targetPath)) {
      throw new Error(`当前运行目录不是迁移目标，拒绝清理源目录：${path.resolve(active)}`);
    }

    if (fs.existsSync(state.sourcePath)) {
      fs.rmSync(state.sourcePath, { recursive: true, force: true });
    }
    pruneBackups();
    fs.rmSync(statePaths(state.bootstrapFile).markerPath, { force: true });
    return writeResult({ ok: true, finishedAt: new Date().toISOString() });
  } catch (error) {
    // 失败不删源；marker 保留供下次重试，同时写结果让引导页显示原因。
    return writeResult({ ok: false, error: String(error instanceof Error ? error.message : error), finishedAt: new Date().toISOString() });
  }
}

/** 备份保留策略：只留最近 2 份，避免含 API Key 的全量快照无限累积 */
function pruneBackups(keep = 2): void {
  try {
    const root = backupRoot();
    if (!fs.existsSync(root)) return;
    const names = fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
    for (const name of names.slice(0, Math.max(0, names.length - keep))) {
      fs.rmSync(path.join(root, name), { recursive: true, force: true });
    }
  } catch { /* 清理失败不阻断迁移 */ }
}

/**
 * 回滚：阶段 B 之前恢复 bootstrap 并清 marker。
 * 新目录已经启用后不再允许回滚——此时旧目录保留是安全网，回滚配置指针反而会让用户丢数据。
 */
export function abortMigration(): MigrationResult {
  const state = readMigrationState();
  const active = (process.env.MOFORGE_DATA_DIR || process.env.MOFANG_DATA_DIR || "").trim();
  if (state && active && path.resolve(active) === path.resolve(state.targetPath)) {
    return writeResult({
      ok: false,
      error: "新目录已经启用，不能再回滚；原目录仍保留，如需回退请重新发起一次迁移",
      finishedAt: new Date().toISOString(),
    });
  }
  if (state?.previousBootstrap) {
    fs.mkdirSync(path.dirname(state.bootstrapFile), { recursive: true });
    fs.writeFileSync(state.bootstrapFile, state.previousBootstrap, "utf8");
  } else if (state?.bootstrapFile && fs.existsSync(state.bootstrapFile)) {
    fs.rmSync(state.bootstrapFile, { force: true });
  }
  if (state) {
    try { fs.rmSync(statePaths(state.bootstrapFile).markerPath, { force: true }); } catch { /* ignore */ }
  }
  return writeResult({ ok: false, error: "迁移已回滚，源目录保持原样", finishedAt: new Date().toISOString() });
}

/** 诊断用：老目录探测 */
export function discoverLegacy(): Array<{ path: string; hasData: boolean }> {
  const home = os.homedir();
  return [".moforge", ".mofang", ".ai-coding-tool"].map((name) => {
    const dir = path.join(home, name);
    let hasData = false;
    try {
      hasData = fs.existsSync(path.join(dir, "config.json")) || fs.existsSync(path.join(dir, "sessions.db"));
    } catch { /* ignore */ }
    return { path: dir, hasData };
  });
}
