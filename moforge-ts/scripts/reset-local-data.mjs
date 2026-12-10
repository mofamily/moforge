#!/usr/bin/env node
/**
 * 墨坊（MoForge）本地数据重置脚本
 *
 * 用途：把墨坊恢复到「首次安装」状态，用于从头做功能测试。
 * 用法：node scripts/reset-local-data.mjs [--dry-run] [--no-backup]
 *
 * 默认行为：
 *   1) 备份全部待清理数据到 .workbuddy/data-backups/reset-<时间戳>/（含 config.json 的 API Key）
 *   2) 停止监听 1421 / 3001 的墨坊 dev 服务
 *   3) 清理：~/.moforge、~/.mofang、~/.ai-coding-tool、旧工程 workspace/.moforge/rag
 *   4) 校验：确认数据已清空、端口已释放
 *
 * 选项：
 *   --dry-run   只打印将要执行的操作，不实际改动
 *   --no-backup 跳过备份（不推荐；默认会备份，方便找回 API Key）
 *
 * 注意：清理范围不含脚本自身与 .workbuddy/data-backups（备份区）。
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 脚本位于 <repo>/moforge-ts/scripts/，工作区根是其上一级
const WORKSPACE = path.resolve(__dirname, "..", "..");
const HOME = os.homedir();

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const NO_BACKUP = args.includes("--no-backup");

const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_");
const backupRoot = path.join(WORKSPACE, ".workbuddy", "data-backups", `reset-${stamp}`);

// 待清理目标（目录整体删除）
const TARGETS = [
  { label: "当前生效数据目录", path: path.join(HOME, ".moforge") },
  { label: "历史数据目录(mofang)", path: path.join(HOME, ".mofang") },
  { label: "历史数据目录(ai-coding-tool)", path: path.join(HOME, ".ai-coding-tool") },
  {
    label: "旧工程 RAG 索引",
    path: path.join(WORKSPACE, "ai-coding-tool-ts", "workspace", ".moforge", "rag"),
  },
];

// 墨坊 dev 服务端口
const PORTS = [1421, 3001];

function log(...a) {
  console.log("[reset]", ...a);
}

function exists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

function dirSize(p) {
  let total = 0;
  let files = 0;
  try {
    const st = fs.statSync(p);
    if (st.isFile()) return { bytes: st.size, files: 1 };
  } catch {
    return { bytes: 0, files: 0 };
  }
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) walk(fp);
      else {
        try {
          total += fs.statSync(fp).size;
          files++;
        } catch {}
      }
    }
  };
  walk(p);
  return { bytes: total, files };
}

function fmt(n) {
  return (n / 1024 / 1024).toFixed(2) + " MB";
}

function findListenerPids(port) {
  try {
    const out = execSync(`netstat -ano`, { encoding: "utf8" });
    const pids = new Set();
    for (const line of out.split(/\r?\n/)) {
      if (!line.includes("LISTENING")) continue;
      // Windows netstat: TCP  local  foreign  LISTENING  pid
      const m = line.match(/:(\d+)\s+.*?LISTENING\s+(\d+)/);
      if (m && Number(m[1]) === port) pids.add(Number(m[2]));
    }
    return [...pids];
  } catch {
    return [];
  }
}

function stopServices() {
  for (const port of PORTS) {
    const pids = findListenerPids(port);
    for (const pid of pids) {
      if (DRY_RUN) {
        log(`[dry-run] 将停止 PID ${pid}（端口 ${port}）`);
        continue;
      }
      try {
        execSync(`taskkill /PID ${pid} /F`, { stdio: "ignore" });
        log(`已停止 PID ${pid}（端口 ${port}）`);
      } catch (e) {
        log(`停止 PID ${pid} 失败：${e.message}`);
      }
    }
    if (!pids.length) log(`端口 ${port} 无监听进程`);
  }
}

function backup() {
  if (NO_BACKUP) {
    log("跳过备份（--no-backup）");
    return;
  }
  fs.mkdirSync(backupRoot, { recursive: true });
  const names = ["moforge", "mofang", "ai-coding-tool", "legacy-workspace"];
  for (let i = 0; i < TARGETS.length; i++) {
    const src = TARGETS[i].path;
    if (!exists(src)) continue;
    const dst = path.join(backupRoot, names[i]);
    fs.mkdirSync(dst, { recursive: true });
    fs.cpSync(src, dst, { recursive: true, force: true });
    log(`已备份 ${TARGETS[i].label} -> ${dst}`);
  }
  const s = dirSize(backupRoot);
  log(`备份完成：${s.files} 文件，${fmt(s.bytes)} -> ${backupRoot}`);
}

function clean() {
  for (const t of TARGETS) {
    if (!exists(t.path)) {
      log(`跳过（不存在）：${t.label} ${t.path}`);
      continue;
    }
    const s = dirSize(t.path);
    if (DRY_RUN) {
      log(`[dry-run] 将清理 ${t.label} ${t.path}（${s.files} 文件，${fmt(s.bytes)}）`);
      continue;
    }
    fs.rmSync(t.path, { recursive: true, force: true });
    log(`已清理 ${t.label} ${t.path}（${s.files} 文件，${fmt(s.bytes)}）`);
  }
}

function verify() {
  if (DRY_RUN) return;
  log("--- 校验 ---");
  for (const t of TARGETS) {
    log(`${exists(t.path) ? "❌ 仍存在" : "✅ 已清空"}  ${t.label}`);
  }
  for (const port of PORTS) {
    const pids = findListenerPids(port);
    log(`${pids.length ? "❌ 仍在监听 pid=" + pids.join(",") : "✅ 已释放"}  端口 ${port}`);
  }
  if (!NO_BACKUP) log(`备份保留在：${backupRoot}`);
}

function main() {
  log("墨坊本地数据重置" + (DRY_RUN ? "（dry-run）" : ""));
  log(`工作区：${WORKSPACE}`);
  backup();
  stopServices();
  clean();
  verify();
  log("完成。重新启动墨坊即可从首次使用状态开始验证。");
}

main();
