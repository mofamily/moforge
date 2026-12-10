/**
 * Web 服务端薄入口（数据目录可配置化设计 v3 · Phase 1）
 *
 * 关键约束：**本文件不得 import @moforge/core**。
 * core 的 DATA_DIR 是 import 时求值的模块常量，一旦提前加载，
 * 引导阶段设置的 MOFORGE_DATA_DIR 就再也生效不了。
 * 因此这里只写一份极简 bootstrap 读写（与 core/src/config/data-dir-config.ts 同口径），
 * 确认目录、写入 env 之后，才用动态 import 加载真正的服务入口 index.js。
 */
import express from "express";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  finishMigration,
  migrationTargetStatus,
  readMigrationResult,
} from "./services/data-dir-migration.js";
import { setupRouter } from "./routes/setup.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** 源码态为 packages/web/server/src，编译态为 .../dist，向上两级都是 packages/web */
const WEB_ROOT = path.resolve(HERE, "../..");
const PRIMARY_BOOTSTRAP = process.env.MOFORGE_BOOTSTRAP || path.join(WEB_ROOT, "moforge.data-dir.json");
const FALLBACK_BOOTSTRAP = path.join(os.homedir(), ".moforge", "location.json");
const PORT = process.env.PORT ? Number(process.env.PORT) : 3001;
const HOST = process.env.HOST || "127.0.0.1";
/** 引导完成后让 launcher 重启的退出码 */
export const RESTART_EXIT_CODE = 75;
/** v4：进入强制配置弹窗的原因；空字符串表示不是引导态 */
let setupReason = "";

type Mode = "home" | "install" | "custom";
interface Bootstrap {
  version: 1;
  mode: Mode;
  root?: string;
  perUser: boolean;
  createdAt: string;
}

function envOverride(): string | null {
  const value = (process.env.MOFORGE_DATA_DIR ?? process.env.MOFANG_DATA_DIR)?.trim();
  return value ? path.resolve(value) : null;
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
  const override = envOverride();
  if (override) return override;
  if (bootstrap.mode === "home") return resolveLegacyHome();
  const root = bootstrap.root ? path.resolve(bootstrap.root) : "";
  if (!root) return null;
  return bootstrap.perUser ? path.join(root, currentUsername()) : root;
}

/** 系统原生目录选择（与 system.ts 同脚本，引导模式下主服务尚未加载，故单独实现） */
function pickDirectory(): Promise<string | null> {
  return new Promise((resolve) => {
    if (process.platform !== "win32") return resolve(null);
    const here = HERE;
    const candidates = [
      path.join(here, "..", "scripts", "pick-folder.ps1"),
      path.join(here, "..", "..", "scripts", "pick-folder.ps1"),
      path.join(process.cwd(), "server", "scripts", "pick-folder.ps1"),
    ];
    const script = candidates.find((p) => fs.existsSync(p));
    if (!script) return resolve(null);
    execFile(
      "powershell.exe",
      ["-NoProfile", "-STA", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
      { timeout: 300_000, windowsHide: true, maxBuffer: 1024 * 64 },
      (err, stdout) => resolve(err || !String(stdout || "").trim() ? null : String(stdout).trim()),
    );
  });
}

/** 引导模式：只提供 setup API + 静态前端，绝不加载含 core 的主服务 */
function startGuide(): void {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/setup/status", (_req, res) => {
    const home = os.homedir();
    const migrationResult = readMigrationResult();
    const reason = setupReason
      || (migrationResult?.ok === false ? `上次迁移收尾失败：${migrationResult.error || "未知原因"}` : "");
    res.json({
      needsSetup: true,
      setupReason: reason,
      migrationResult,
      envOverride: Boolean(envOverride()),
      envOverridePath: envOverride(),
      bootstrapFile: PRIMARY_BOOTSTRAP,
      defaultRoot: path.join(home, ".moforge"),
      installRoot: path.join(WEB_ROOT, "runData"),
      legacyDirs: [".moforge", ".mofang", ".ai-coding-tool"].map((name) => {
        const dir = path.join(home, name);
        return { path: dir, hasData: hasData(dir) };
      }),
    });
  });

  app.post("/api/setup/pick-directory", async (_req, res) => {
    res.json({ path: await pickDirectory() });
  });

  // 引导模式下也要能迁移老数据（setupRouter 不依赖 core）
  app.use("/api/setup", setupRouter);

  app.post("/api/setup/data-dir", (req, res) => {
    const body = (req.body || {}) as { mode?: unknown; root?: unknown; perUser?: unknown };
    const mode = body.mode;
    if (mode !== "home" && mode !== "install" && mode !== "custom") {
      return res.status(400).json({ error: "mode 必须是 home / install / custom" });
    }
    const rawRoot = typeof body.root === "string" ? body.root.trim() : "";
    if (mode !== "home" && (!rawRoot || !path.isAbsolute(rawRoot))) {
      return res.status(400).json({ error: "自定义与安装目录模式必须给出绝对路径" });
    }
    const value: Bootstrap = {
      version: 1,
      mode,
      ...(rawRoot ? { root: path.resolve(rawRoot) } : {}),
      perUser: body.perUser !== false,
      createdAt: new Date().toISOString(),
    };
    try {
      // 项目根不可写时退到用户级 location.json（首页仅存指针，不放业务数据）
      let target = PRIMARY_BOOTSTRAP;
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.accessSync(path.dirname(target), fs.constants.W_OK);
      } catch {
        target = FALLBACK_BOOTSTRAP;
      }
      writeBootstrap(target, value);
      res.json({ ok: true, bootstrapFile: target, restartRequired: true });
      // 让 launcher 拉起新进程，确保 core 在干净的 env 下加载
      setTimeout(() => process.exit(RESTART_EXIT_CODE), 150);
    } catch (error) {
      res.status(500).json({ error: `写入数据目录配置失败：${String(error)}` });
    }
  });

  // 静态托管：让直接访问 3001 的用户也能看到引导页（dev 下仍由 Vite 1421 提供）
  const distDir = path.join(WEB_ROOT, "dist");
  const indexHtml = path.join(distDir, "index.html");
  if (fs.existsSync(indexHtml)) app.use(express.static(distDir));
  app.get("*", (req, res) => {
    if (req.path.startsWith("/api/")) return res.status(404).json({ error: "接口不存在" });
    if (fs.existsSync(indexHtml)) return res.sendFile(indexHtml);
    return res.status(404).json({ error: "Web 前端产物不存在，请先启动 Vite（pnpm run dev:web）" });
  });

  app.listen(PORT, HOST, () => {
    console.log(`[moforge] 尚未配置数据目录，引导模式运行于 http://${HOST}:${PORT}`);
  });
}

async function main(): Promise<void> {
  const bootstrap = readBootstrap(PRIMARY_BOOTSTRAP) || readBootstrap(FALLBACK_BOOTSTRAP);
  if (!bootstrap && !envOverride()) {
    setupReason = "尚未配置数据目录，必须先选择一次存放位置。";
    startGuide();
    return;
  }
  const dir = bootstrap
    ? resolveDataDir(bootstrap)
    : envOverride();
  if (!dir) {
    // v4：配置损坏不再静默退出，直接把用户带回强制配置弹窗
    setupReason = `数据目录配置读取失败或字段非法：${PRIMARY_BOOTSTRAP}`;
    console.warn(`[moforge] ${setupReason}`);
    startGuide();
    return;
  }

  // v4：迁移 marker 仍在但目标数据不完整时，不允许带着半成品目录进业务界面。
  const targetCheck = migrationTargetStatus();
  if (!targetCheck.ok) {
    setupReason = `迁移目标数据不完整：${targetCheck.error}。请重新选择数据目录或重新发起迁移。`;
    console.warn(`[moforge] ${setupReason}`);
    startGuide();
    return;
  }

  process.env.MOFORGE_DATA_DIR = dir;
  // 标记"由 bootstrap 注入"，供设置页区分正常托管与用户手动 env 覆盖
  process.env.MOFORGE_DATA_DIR_MANAGED = "1";
  await import("./index.js");

  // 阶段 C：新进程已经基于新目录启动成功，此时才清理旧目录；失败只告警不阻断。
  setTimeout(() => {
    const result = finishMigration();
    if (result.ok) {
      if (result.finishedAt) console.log("[moforge] 迁移收尾：源目录清理完成");
    } else {
      console.warn(`[moforge] 迁移收尾失败（源目录已保留）：${result.error}`);
    }
  }, 800);
}

void main();
