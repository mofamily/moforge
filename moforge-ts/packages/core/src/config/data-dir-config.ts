/**
 * 数据目录 bootstrap 配置（数据目录可配置化设计 v3 · Phase 1）
 *
 * 本文件**刻意无副作用**：不 import ./data-dir，不读取 DATA_DIR 常量。
 * 原因：DATA_DIR 是模块级常量（import 时求值），引导必须在它求值之前完成；
 * 启动入口只读取本文件，确认目录后才设置 MOFORGE_DATA_DIR 并加载 core 主模块。
 *
 * 历史兼容：mode=home 仍复用 ~/.moforge → ~/.mofang → ~/.ai-coding-tool 三级回退，
 * 不移动、不删除任何既有目录（迁移由独立事务完成）。
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/** 三种目录形态：用户目录 / 安装目录下 / 自定义 */
export type DataDirMode = "home" | "install" | "custom";

/** bootstrap 文件内容：先于数据目录存在，记录"真实数据目录"如何解析 */
export interface DataDirBootstrap {
  version: 1;
  mode: DataDirMode;
  root?: string;
  perUser: boolean;
  createdAt: string;
}

/** 老目录探测结果 */
export interface LegacyDataDirInfo {
  path: string;
  hasData: boolean;
}

const HOME_DIR_NAME = ".moforge";
const LEGACY_MOFANG = ".mofang";
const LEGACY_AI_TOOL = ".ai-coding-tool";
const MODES: DataDirMode[] = ["home", "install", "custom"];

/** 目录是否持有真实数据（与 data-dir.ts 的 holdsData 同口径） */
export function hasData(dir: string): boolean {
  try {
    return fs.existsSync(path.join(dir, "config.json")) || fs.existsSync(path.join(dir, "sessions.db"));
  } catch {
    return false;
  }
}

/** 规范化 bootstrap：非法内容一律视为"未配置"，绝不静默使用未知目录 */
export function normalizeBootstrap(raw: unknown): DataDirBootstrap | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<DataDirBootstrap>;
  if (value.version !== 1) return null;
  if (!value.mode || !MODES.includes(value.mode)) return null;
  const mode = value.mode as DataDirMode;
  const root = typeof value.root === "string" ? value.root.trim() : "";
  if (mode !== "home" && !root) return null;
  if (root && !path.isAbsolute(root)) return null;
  return {
    version: 1,
    mode,
    ...(root ? { root: path.resolve(root) } : {}),
    perUser: value.perUser !== false,
    createdAt: typeof value.createdAt === "string" ? value.createdAt : new Date().toISOString(),
  };
}

/** 读 bootstrap；不存在/损坏返回 null（调用方据此进入引导） */
export function readBootstrap(file: string): DataDirBootstrap | null {
  try {
    const raw = fs.readFileSync(file, "utf8");
    return normalizeBootstrap(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** 写 bootstrap（先建父目录，直接写；文件不含密钥，无需 0600） */
export function writeBootstrap(file: string, value: DataDirBootstrap): void {
  const normalized = normalizeBootstrap(value);
  if (!normalized) throw new Error("bootstrap 配置非法");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(normalized, null, 2) + "\n", "utf8");
}

/** home 形态下的三级回退（与 data-dir.ts resolveDataDir 同顺序） */
export function resolveLegacyHomeDir(home: string = os.homedir()): string {
  const next = path.join(home, HOME_DIR_NAME);
  const mofang = path.join(home, LEGACY_MOFANG);
  const aiTool = path.join(home, LEGACY_AI_TOOL);
  try {
    if (hasData(next)) return next;
    if (hasData(mofang)) return mofang;
    if (fs.existsSync(aiTool)) return aiTool;
  } catch {
    /* 权限异常等沿用现名目录 */
  }
  return next;
}

/** 取当前账号名；失败时给出稳定兜底，绝不让引导因 os.userInfo 抛错而卡死 */
function currentUsername(env: NodeJS.ProcessEnv): string {
  const fromEnv = process.platform === "win32"
    ? (env.USERNAME || env.USER)
    : (env.USER || env.LOGNAME);
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  try {
    const name = os.userInfo().username;
    if (name && name.trim()) return name.trim();
  } catch {
    /* 某些服务账号下 os.userInfo 会抛错 */
  }
  return "default";
}

/**
 * 解析最终数据目录。
 * @returns 目录绝对路径；**null 表示尚未配置，调用方必须进入引导**（D1：不静默使用默认目录）
 */
export function resolveEffectiveDataDir(
  bootstrap: DataDirBootstrap | null,
  env: NodeJS.ProcessEnv = process.env,
  options: { home?: string; username?: string } = {},
): string | null {
  // 环境变量优先级最高：隔离测试 / 老部署脚本仍可用。
  const override = (env.MOFORGE_DATA_DIR ?? env.MOFANG_DATA_DIR)?.trim();
  if (override) return path.resolve(override);

  if (!bootstrap) return null;
  if (bootstrap.mode === "home") return resolveLegacyHomeDir(options.home ?? os.homedir());

  const root = bootstrap.root ? path.resolve(bootstrap.root) : "";
  if (!root || !path.isAbsolute(root)) return null;
  if (!bootstrap.perUser) return root;
  const username = options.username ?? currentUsername(env);
  return path.join(root, username);
}

/** 引导页用：探测三代老目录，供用户选择"迁移 / 全新开始" */
export function discoverLegacyDataDirs(home: string = os.homedir()): LegacyDataDirInfo[] {
  return [HOME_DIR_NAME, LEGACY_MOFANG, LEGACY_AI_TOOL].map((name) => {
    const dir = path.join(home, name);
    return { path: dir, hasData: hasData(dir) };
  });
}
