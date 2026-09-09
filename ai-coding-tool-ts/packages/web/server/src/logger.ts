/**
 * 统一结构化日志（F4）：取代散落的 console + 静默 catch。
 *
 * P0 增强：
 * - 支持文件落盘（~/.ai-coding-tool/logs/server.log）+ 大小轮转（默认 5MB × 5 份）；
 * - 通过 `loggerEvents` EventEmitter 把每条日志广播给上层（WebSocket 实时 server_log 流），
 *   供前端 LogPanel 展示后端运行时日志。
 *
 * 设计要点：
 * - 统一时间戳 + 级别 + 域（scope）前缀，便于排查；
 * - debug 级仅在 DEBUG 环境变量开启时输出，避免生产噪声；
 * - 文件不可用时静默降级为仅 console，不阻塞主流程。
 */

import { EventEmitter } from "events";
import * as fs from "fs";
import * as path from "path";
import os from "os";

type Level = "info" | "warn" | "error" | "debug";

const LOG_DIR = path.join(os.homedir(), ".ai-coding-tool", "logs");
const LOG_FILE = path.join(LOG_DIR, "server.log");
const MAX_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_FILES = 5;

/** 把每条日志以结构化对象形式广播（供 WebSocket server_log 推送） */
export const loggerEvents = new EventEmitter();
loggerEvents.setMaxListeners(50);

function ensureDir(): void {
  try {
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
  } catch {
    /* best-effort：目录不可用时降级为仅 console */
  }
}

/** 超出阈值时轮转：server.log → server.log.1 → … → server.log.MAX_FILES（最旧删除）。 */
function rotateIfNeeded(): void {
  try {
    if (!fs.existsSync(LOG_FILE)) return;
    const { size } = fs.statSync(LOG_FILE);
    if (size < MAX_BYTES) return;
    for (let i = MAX_FILES - 1; i >= 1; i--) {
      const src = i === 1 ? LOG_FILE : `${LOG_FILE}.${i - 1}`;
      const dst = `${LOG_FILE}.${i}`;
      if (fs.existsSync(src)) {
        try {
          fs.renameSync(src, dst);
        } catch {
          /* 轮转失败不致命 */
        }
      }
    }
  } catch {
    /* 统计/轮转异常不致命 */
  }
}

function appendToFile(line: string): void {
  try {
    ensureDir();
    rotateIfNeeded();
    fs.appendFileSync(LOG_FILE, line + "\n");
  } catch {
    /* 文件不可用时不阻塞主流程 */
  }
}

function fmt(level: Level, scope: string, msg: string, meta?: unknown): string {
  const ts = new Date().toISOString();
  const base = `[${ts}][${level.toUpperCase()}][${scope}] ${msg}`;
  if (meta === undefined) return base;
  return `${base} ${typeof meta === "string" ? meta : JSON.stringify(meta)}`;
}

/** 广播一条日志（结构化对象，不含控制台前缀），供上层订阅。 */
function emitEvent(level: Level, scope: string, message: string): void {
  try {
    loggerEvents.emit("log", {
      level,
      scope,
      message,
      timestamp: new Date().toISOString(),
    });
  } catch {
    /* 广播失败不致命 */
  }
}

function metaString(meta: unknown): string {
  if (meta === undefined) return "";
  return typeof meta === "string" ? meta : JSON.stringify(meta);
}

export const logger = {
  info: (scope: string, msg: string, meta?: unknown) => {
    const t = fmt("info", scope, msg, meta);
    console.log(t);
    appendToFile(t);
    const m = metaString(meta);
    emitEvent("info", scope, m ? `${msg} ${m}` : msg);
  },
  warn: (scope: string, msg: string, meta?: unknown) => {
    const t = fmt("warn", scope, msg, meta);
    console.warn(t);
    appendToFile(t);
    const m = metaString(meta);
    emitEvent("warn", scope, m ? `${msg} ${m}` : msg);
  },
  error: (scope: string, msg: string, meta?: unknown) => {
    const t = fmt("error", scope, msg, meta);
    console.error(t);
    appendToFile(t);
    const m = metaString(meta);
    emitEvent("error", scope, m ? `${msg} ${m}` : msg);
  },
  debug: (scope: string, msg: string, meta?: unknown) => {
    if (!process.env.DEBUG) return;
    const t = fmt("debug", scope, msg, meta);
    console.debug(t);
    appendToFile(t);
    const m = metaString(meta);
    emitEvent("debug", scope, m ? `${msg} ${m}` : msg);
  },
};
