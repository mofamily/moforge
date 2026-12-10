#!/usr/bin/env node
/**
 * Web 后端托管启动器（数据目录可配置化设计 v3 · Phase 1）
 *
 * 职责：
 * 1. 以 tsx 启动 packages/web/server/src/bootstrap-entry.ts；
 * 2. 收到退出码 75（引导写完 bootstrap）时自动重启后端，让 core 在干净 env 下加载；
 * 3. 之后的数据迁移阶段 B（进程外完成切配置/删源）也在这里扩展。
 *
 * 仅用于 pnpm run dev:web；直接跑 dev:server 仍是裸启动，不做托管。
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPTS_DIR, "..");
const WEB_ROOT = path.join(ROOT, "packages", "web");
/** .bin/tsx 在 Windows 下是 bash shim，不能直接给 node 执行；取 pnpm 实体 CLI */
function resolveTsxCli() {
  const direct = path.join(WEB_ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  if (fs.existsSync(direct)) return direct;
  const store = path.join(ROOT, "node_modules", ".pnpm");
  try {
    const pkg = fs.readdirSync(store).find((name) => name.startsWith("tsx@"));
    if (pkg) {
      const cli = path.join(store, pkg, "node_modules", "tsx", "dist", "cli.mjs");
      if (fs.existsSync(cli)) return cli;
    }
  } catch { /* 依赖未安装 */ }
  return direct;
}
const TSX_BIN = resolveTsxCli();
const SERVER_ENTRY = path.join(WEB_ROOT, "server", "src", "bootstrap-entry.ts");
const FINISH_CLI = path.join(WEB_ROOT, "server", "src", "services", "migration-finisher-cli.ts");
const RESTART_EXIT_CODE = 75;
/** v3 §14.4：阶段 A 完成，server 已安全退出，由 launcher 在进程外准备重启 */
const MIGRATION_EXIT_CODE = 76;

/**
 * 后端运行时解析（2026-12-09 #299 / #303）
 *
 * better-sqlite3 是原生模块，编译它的 Node ABI 必须与运行它的 Node ABI 一致。
 * 全家族已统一 Node 22.20.0（.nvmrc + package.json engines，ABI 127）：
 * 优先用项目声明版本，仍做一次真实加载探测——若用户终端不是声明版本或依赖
 * 在别的 ABI 下编译，直接给出明确告警，而不是静默拿一个"碰巧能跑"的高版本。
 * Vite 不加载原生模块所以前端总能起，后端必须在这里把 Node 选对。
 */
let NODE_BIN = process.execPath;

/** 项目声明的 Node 版本（.nvmrc）。 */
function declaredNodeVersion() {
  const file = path.join(ROOT, ".nvmrc");
  try {
    const value = fs.readFileSync(file, "utf8").trim().replace(/^v/, "");
    return /^\d+\.\d+\.\d+$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

function nodeBinaryCandidates() {
  const exeName = process.platform === "win32" ? "node.exe" : "node";
  const candidates = [];
  const push = (value) => {
    if (!value) return;
    const file = path.resolve(value);
    if (fs.existsSync(file) && !candidates.includes(file)) candidates.push(file);
  };

  const declared = declaredNodeVersion();
  const nvmHomes = [
    process.env.NVM_HOME,
    process.env.NVM_SYMLINK ? path.dirname(process.env.NVM_SYMLINK) : "",
    process.env.APPDATA ? path.join(process.env.APPDATA, "nvm") : "",
  ].filter(Boolean);

  // ① 显式覆盖最高优先；② 项目声明版本；③ 当前进程（nvm use 已生效时就是它）。
  push(process.env.MOFORGE_NODE_BIN);
  for (const home of nvmHomes) if (declared) push(path.join(home, `v${declared}`, exeName));
  push(process.execPath);
  push(process.env.NVM_SYMLINK ? path.join(process.env.NVM_SYMLINK, exeName) : "");

  // ④ 兜底：其它已安装版本（降序）——只在声明版本缺失/加载失败时才可能命中。
  for (const home of nvmHomes) {
    if (!fs.existsSync(home)) continue;
    push(path.join(home, "current", exeName));
    const versions = fs.readdirSync(home, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && /^v\d+\.\d+\.\d+$/.test(entry.name))
      .map(entry => entry.name)
      .sort((a, b) => {
        const pa = a.slice(1).split(".").map(Number);
        const pb = b.slice(1).split(".").map(Number);
        for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pb[i] - pa[i];
        return 0;
      });
    for (const version of versions) push(path.join(home, version, exeName));
  }
  return candidates;
}

function nativeModuleEntry() {
  try {
    const coreSession = path.join(ROOT, "packages", "core", "src", "session", "session-manager.ts");
    return createRequire(coreSession).resolve("better-sqlite3");
  } catch {
    return null;
  }
}

function probeNode(binary, entry) {
  const result = spawnSync(
    binary,
    ["-e", "const Database = require(process.argv[1]); const db = new Database(':memory:'); db.close(); process.stdout.write(process.versions.modules)", entry],
    { encoding: "utf8", windowsHide: true },
  );
  return result.status === 0;
}

function resolveRuntimeNode() {
  const candidates = nodeBinaryCandidates();
  const entry = nativeModuleEntry();
  if (!entry) {
    console.warn("[moforge] 未能定位 better-sqlite3，使用当前 Node；若启动报 ABI 错误请设置 MOFORGE_NODE_BIN");
    return process.execPath;
  }
  const declared = declaredNodeVersion();
  for (const binary of candidates) {
    if (!probeNode(binary, entry)) continue;
    const info = spawnSync(binary, ["-p", "process.version + ' ABI=' + process.versions.modules"], { encoding: "utf8", windowsHide: true })
      .stdout?.trim() || "?";
    if (declared && !info.includes(`v${declared} `)) {
      console.warn(`[moforge] 警告：项目声明 Node v${declared}（.nvmrc），实际使用 ${info}。若后续原生模块报错请先 nvm use ${declared}。`);
    }
    if (binary !== process.execPath || (declared && !info.includes(`v${declared} `))) {
      console.log(`[moforge] 后端使用 Node：${binary} (${info})`);
    }
    return binary;
  }
  const hint = declared
    ? `请执行 nvm use ${declared} 后重建原生依赖（npm rebuild better-sqlite3），或设置 MOFORGE_NODE_BIN。`
    : "请设置 MOFORGE_NODE_BIN 指向匹配 Node，或由用户重建原生依赖。";
  throw new Error(`找不到能加载 better-sqlite3 的 Node（声明版本 ${declared ?? "未声明"}）。已检查：${candidates.join("、") || "无"}。${hint}`);
}

try {
  NODE_BIN = resolveRuntimeNode();
} catch (error) {
  console.error(`[moforge] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

if (!fs.existsSync(TSX_BIN)) {
  console.error(`[moforge] 找不到 tsx：${TSX_BIN}，请先安装依赖`);
  process.exit(1);
}

let child = null;
let stopping = false;

/**
 * 进程外完成迁移阶段 B：只校验目标、把 marker 改为 awaitCleanup。
 * 绝不在这里删源——用户明确要求“重启成功后再删”，阶段 C 由新进程或前端接口做。
 */
function prepareMigrationRestartIfNeeded() {
  const result = spawnSync(NODE_BIN, [TSX_BIN, FINISH_CLI, "prepare"], {
    cwd: WEB_ROOT,
    env: process.env,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    console.warn(`[moforge] 迁移阶段 B 未成功（exit=${result.status}），源目录已保留`);
  }
}

function startServer() {
  child = spawn(NODE_BIN, [TSX_BIN, SERVER_ENTRY], {
    cwd: WEB_ROOT,
    env: process.env,
    stdio: "inherit",
  });
  child.on("exit", (code, signal) => {
    child = null;
    if (stopping) return;
    if (code === RESTART_EXIT_CODE) {
      console.log("[moforge] 数据目录配置已更新，正在重启后端…");
      startServer();
      return;
    }
    if (code === MIGRATION_EXIT_CODE) {
      console.log("[moforge] 数据已复制，正在准备切换配置并重启后端…");
      prepareMigrationRestartIfNeeded();
      startServer();
      return;
    }
    process.exitCode = code ?? (signal ? 1 : 0);
  });
  child.on("error", (error) => {
    console.error("[moforge] 后端启动失败：", error);
    if (!stopping) process.exitCode = 1;
  });
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    stopping = true;
    if (child && !child.killed) child.kill(sig);
    process.exitCode = 0;
  });
}

// 上次若在迁移中途崩溃，先尝试完成阶段 B（只校验/打标，不删源）再起服务
prepareMigrationRestartIfNeeded();
startServer();
