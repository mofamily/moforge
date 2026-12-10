/**
 * 桌面端数据目录 bootstrap（数据目录可配置化设计 v3 · Phase 1，v4 修订）
 *
 * Electron 主进程不能 import @moforge/core：core 依赖原生模块，且 DATA_DIR 是 import 时求值。
 * 因此这里保留一份独立的极简实现，与 core/src/config/data-dir-config.ts 同口径。
 * 必须在 createWindow() 与 startServer() 之前调用，保证后端 fork 时 inherit 到正确 env。
 *
 * v4 迁移顺序与 Web 对齐：备份 → 复制 → 写配置 → 重启 → 重启后清理旧目录。
 * 主进程只做前三步并触发 relaunch；清理放在新进程启动时的 ensureDataDirConfigured()。
 */
import { app, dialog } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

type Mode = "home" | "install" | "custom";
interface Bootstrap {
  version: 1;
  mode: Mode;
  root?: string;
  perUser: boolean;
  createdAt: string;
}

interface DesktopMigrationState {
  phase: "awaitCleanup";
  sourcePath: string;
  targetPath: string;
  backupPath: string;
  sourceFileCount: number;
  bootstrapFile: string;
  previousBootstrap: string | null;
  startedAt: string;
}

/** #20：迁移备份统一放安装根下的 backup/<日期时间戳>/；打包态=exe 同级，dev 态=web 包根（与 bootstrap 对齐） */
function desktopInstallRoot(): string {
  if (app.isPackaged) return path.dirname(app.getPath("exe"));
  return path.resolve(__dirname, "..", "..", "web");
}
function desktopBackupRoot(): string {
  return path.join(desktopInstallRoot(), "backup");
}
function backupStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

function bootstrapPath(): string {
  const override = process.env.MOFORGE_BOOTSTRAP?.trim();
  if (override) return path.resolve(override);
  if (app.isPackaged) {
    // exe 同级：安装目录选定后天然可知，且随安装目录走；perMachine:false 保证当前用户可写。
    return path.join(path.dirname(app.getPath("exe")), "moforge.data-dir.json");
  }
  // 开发态与 Web 共用同一份配置，避免两个入口各选各的目录。
  return path.resolve(__dirname, "..", "..", "web", "moforge.data-dir.json");
}

function fallbackPath(): string {
  return path.join(os.homedir(), ".moforge", "location.json");
}

function migrationStatePaths(bootstrapFile: string): { markerPath: string; resultPath: string } {
  const dir = path.dirname(bootstrapFile);
  return {
    markerPath: path.join(dir, "moforge.desktop-migration-state.json"),
    resultPath: path.join(dir, "moforge.desktop-migration-result.json"),
  };
}

function readBootstrap(file: string): Bootstrap | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<Bootstrap>;
    if (raw?.version !== 1 || (raw.mode !== "home" && raw.mode !== "install" && raw.mode !== "custom")) return null;
    const root = typeof raw.root === "string" ? raw.root.trim() : "";
    if (raw.mode !== "home" && (!root || !path.isAbsolute(root))) return null;
    if (root && !path.isAbsolute(root)) return null;
    return {
      version: 1,
      mode: raw.mode,
      ...(root ? { root: path.resolve(root) } : {}),
      perUser: raw.perUser !== false,
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function writeBootstrap(file: string, value: Bootstrap): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", "utf8");
}

function readMigrationState(file: string): DesktopMigrationState | null {
  try {
    const state = JSON.parse(fs.readFileSync(migrationStatePaths(file).markerPath, "utf8")) as DesktopMigrationState;
    if (!state || state.phase !== "awaitCleanup") return null;
    return state;
  } catch {
    return null;
  }
}

function writeMigrationResult(state: DesktopMigrationState, value: { ok: boolean; error?: string }): void {
  const { resultPath } = migrationStatePaths(state.bootstrapFile);
  fs.mkdirSync(path.dirname(resultPath), { recursive: true });
  fs.writeFileSync(
    resultPath,
    JSON.stringify({ ...value, finishedAt: new Date().toISOString() }, null, 2) + "\n",
    "utf8",
  );
}

function hasData(dir: string): boolean {
  try {
    return fs.existsSync(path.join(dir, "config.json")) || fs.existsSync(path.join(dir, "sessions.db"));
  } catch {
    return false;
  }
}

function resolveLegacyHome(): string {
  const home = os.homedir();
  const next = path.join(home, ".moforge");
  const mofang = path.join(home, ".mofang");
  const aiTool = path.join(home, ".ai-coding-tool");
  try {
    if (hasData(next)) return next;
    if (hasData(mofang)) return mofang;
    if (fs.existsSync(aiTool)) return aiTool;
  } catch {
    /* 沿用现名目录 */
  }
  return next;
}

function currentUsername(): string {
  const fromEnv = process.platform === "win32"
    ? (process.env.USERNAME || process.env.USER)
    : (process.env.USER || process.env.LOGNAME);
  if (fromEnv?.trim()) return fromEnv.trim();
  try {
    const name = os.userInfo().username;
    if (name?.trim()) return name.trim();
  } catch {
    /* 服务账号下可能抛错 */
  }
  return "default";
}

function resolveDataDir(bootstrap: Bootstrap): string | null {
  const override = (process.env.MOFORGE_DATA_DIR ?? process.env.MOFANG_DATA_DIR)?.trim();
  if (override) return path.resolve(override);
  if (bootstrap.mode === "home") return resolveLegacyHome();
  const root = bootstrap.root ? path.resolve(bootstrap.root) : "";
  if (!root) return null;
  return bootstrap.perUser ? path.join(root, currentUsername()) : root;
}

export interface DesktopMigrationParams {
  sourcePath: string;
  root: string;
  perUser: boolean;
}

export interface DesktopMigrationResultCleanup {
  ok: boolean;
  error?: string;
  targetPath?: string;
  needsRestart?: boolean;
}

function isInside(child: string, parent: string): boolean {
  const c = path.resolve(child).toLowerCase();
  const p = path.resolve(parent).toLowerCase();
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep);
}

function countFiles(dir: string, skipPath?: string): number {
  let total = 0;
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (skipPath && isInside(full, skipPath)) continue;
      if (entry.isDirectory()) walk(full);
      else total += 1;
    }
  };
  walk(dir);
  return total;
}

function pruneDesktopBackups(keep = 2): void {
  try {
    const root = desktopBackupRoot();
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
 * 桌面端迁移前半段：由主进程执行（用户拍板方案），调用前必须先停掉后端子进程，
 * 否则 Windows 下 sessions.db 仍被 better-sqlite3 持有，rename/删除会失败。
 * v4：只备份 + 复制 + 切配置 + 写 marker；**不删源**，重启成功后由 cleanupDesktopMigrationAfterRestart() 收尾。
 */
export function migrateDataDirDesktop(
  params: DesktopMigrationParams,
  onStep?: (step: number) => void,
): DesktopMigrationResultCleanup {
  let restoreBootstrap: (() => void) | null = null;
  let markerPath: string | null = null;
  try {
    const source = path.resolve(String(params.sourcePath || ""));
    const root = path.resolve(String(params.root || ""));
    if (!source || !fs.existsSync(source) || !fs.statSync(source).isDirectory()) throw new Error("源目录不存在");
    if (!root || !path.isAbsolute(root)) throw new Error("目标根目录必须是绝对路径");
    const target = params.perUser ? path.join(root, currentUsername()) : root;
    if (isInside(target, source)) throw new Error("目标目录不能在源目录内部");
    if (isInside(source, target)) throw new Error("源目录不能在目标目录内部");
    // #20：备份根（安装目录/backup）不能在源或目标内部，否则删源会误删备份。
    const bkRoot = desktopBackupRoot();
    if (isInside(bkRoot, source) || isInside(bkRoot, target)) {
      throw new Error("备份目录不能位于源目录或目标目录内部，请把数据目录选在安装目录之外");
    }
    // 目标根可能尚未创建，向上找最近的存在目录做可写校验
    let probe = root;
    while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
    fs.accessSync(probe, fs.constants.W_OK);
    if (fs.existsSync(target) && fs.readdirSync(target).length > 0) throw new Error(`目标目录已存在且非空：${target}`);

    const sourceCount = countFiles(source);
    // #20：备份改到安装根 backup/<日期时间戳>/<源目录名>，与数据目录解耦。
    const backup = path.join(desktopBackupRoot(), backupStamp(), path.basename(source));
    const file = bootstrapPath();
    let previous: string | null = null;
    try {
      if (fs.existsSync(file)) previous = fs.readFileSync(file, "utf8");
    } catch { /* ignore */ }
    restoreBootstrap = () => {
      try {
        if (previous !== null) fs.writeFileSync(file, previous, "utf8");
        else fs.rmSync(file, { force: true });
      } catch { /* ignore */ }
    };

    onStep?.(1);
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.cpSync(source, backup, { recursive: true, force: true });

    onStep?.(2);
    fs.mkdirSync(target, { recursive: true });
    fs.cpSync(source, target, { recursive: true, force: true });
    if (countFiles(target, backup) < sourceCount) throw new Error("复制校验失败，已保留源目录");

    onStep?.(3);
    writeBootstrap(file, {
      version: 1,
      mode: "custom",
      root,
      perUser: params.perUser,
      createdAt: new Date().toISOString(),
    });

    const state: DesktopMigrationState = {
      phase: "awaitCleanup",
      sourcePath: source,
      targetPath: target,
      backupPath: backup,
      sourceFileCount: sourceCount,
      bootstrapFile: file,
      previousBootstrap: previous,
      startedAt: new Date().toISOString(),
    };
    markerPath = migrationStatePaths(file).markerPath;
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    fs.writeFileSync(markerPath, JSON.stringify(state, null, 2) + "\n", "utf8");

    onStep?.(4);
    return { ok: true, targetPath: target, needsRestart: true };
  } catch (error) {
    restoreBootstrap?.();
    if (markerPath) {
      try { fs.rmSync(markerPath, { force: true }); } catch { /* ignore */ }
    }
    return { ok: false, error: String(error instanceof Error ? error.message : error) };
  }
}

/** 新进程启动后清理旧目录；失败只告警，绝不阻断启动，marker 保留供下次重试 */
export function cleanupDesktopMigrationAfterRestart(): void {
  const state = readMigrationState(bootstrapPath()) || readMigrationState(fallbackPath());
  if (!state) return;
  try {
    const active = (process.env.MOFORGE_DATA_DIR || process.env.MOFANG_DATA_DIR || "").trim();
    if (!active || path.resolve(active) !== path.resolve(state.targetPath)) {
      throw new Error(`当前运行目录不是迁移目标：${path.resolve(active || ".")}`);
    }
    if (!fs.existsSync(state.targetPath)) throw new Error(`目标目录不存在：${state.targetPath}`);
    const copied = countFiles(state.targetPath, state.backupPath);
    if (copied < state.sourceFileCount) {
      throw new Error(`文件数校验失败：源 ${state.sourceFileCount}，目标 ${copied}`);
    }

    if (fs.existsSync(state.sourcePath)) {
      fs.rmSync(state.sourcePath, { recursive: true, force: true });
    }
    pruneDesktopBackups();
    fs.rmSync(migrationStatePaths(state.bootstrapFile).markerPath, { force: true });
    writeMigrationResult(state, { ok: true });
  } catch (error) {
    console.warn(`[moforge] 桌面迁移收尾失败（源目录已保留）：${String(error)}`);
    writeMigrationResult(state, { ok: false, error: String(error instanceof Error ? error.message : error) });
  }
}

/** 启动前确保配置存在；返回最终数据目录，并写入 process.env 供后端子进程继承 */
export function ensureDataDirConfigured(): string {
  const override = (process.env.MOFORGE_DATA_DIR ?? process.env.MOFANG_DATA_DIR)?.trim();
  const primary = bootstrapPath();
  const fallback = fallbackPath();
  let bootstrap = readBootstrap(primary) || readBootstrap(fallback);

  if (!bootstrap && !override) {
    const legacyHint = [".moforge", ".mofang", ".ai-coding-tool"]
      .map((name) => path.join(os.homedir(), name))
      .filter((dir) => hasData(dir));
    const detail = legacyHint.length
      ? `检测到旧数据目录：\n${legacyHint.join("\n")}\n可在设置页迁移（迁移会做完整备份）。`
      : "首次使用，请选择对话记录与配置存放的位置。";

    const choice = dialog.showMessageBoxSync({
      type: "question",
      title: "墨坊 · 选择数据目录",
      message: "请选择墨坊的数据存放位置（以后可在设置中更换）",
      detail,
      buttons: ["C 盘用户目录（推荐）", "安装目录 runData", "自定义目录…"],
      defaultId: 0,
      cancelId: -1,
      noLink: true,
    });
    if (choice < 0) throw new Error("用户取消了数据目录选择");

    let mode: Mode = "home";
    let root = "";
    if (choice === 1) {
      mode = "install";
      root = path.join(path.dirname(app.getPath("exe")), "runData");
    } else if (choice === 2) {
      const picked = dialog.showOpenDialogSync({
        title: "选择数据根目录",
        properties: ["openDirectory", "createDirectory"],
      });
      if (!picked?.[0]) throw new Error("用户取消了目录选择");
      mode = "custom";
      root = picked[0];
    }
    // 分层单独问一次，并把原因讲清楚（D2：不能默默做）
    const perUserAnswer = dialog.showMessageBoxSync({
      type: "question",
      title: "墨坊 · 多用户隔离",
      message: choice === 0 ? "用户目录本身已按账号隔离，无需再分层。" : "是否按 Windows 用户名再建一层目录？",
      detail: "多个账号共用同一份安装时，每层目录只放自己的对话记录与 API Key，互不干扰。",
      buttons: ["是（推荐）", "否"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    bootstrap = {
      version: 1,
      mode,
      ...(root ? { root } : {}),
      perUser: choice !== 0 && perUserAnswer === 0,
      createdAt: new Date().toISOString(),
    };

    let target = primary;
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.accessSync(path.dirname(target), fs.constants.W_OK);
    } catch {
      target = fallback;
    }
    writeBootstrap(target, bootstrap);
  }

  if (!bootstrap) throw new Error("数据目录配置读取失败");
  const dir = resolveDataDir(bootstrap);
  if (!dir) throw new Error("数据目录配置非法，请检查 bootstrap 文件");
  process.env.MOFORGE_DATA_DIR = dir;
  process.env.MOFORGE_DATA_DIR_MANAGED = "1";

  // v4：新进程已确认使用新目录，此时才清理上一轮迁移的旧目录。
  cleanupDesktopMigrationAfterRestart();
  return dir;
}
