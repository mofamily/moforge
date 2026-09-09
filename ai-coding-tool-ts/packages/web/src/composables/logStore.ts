/**
 * 后端实时日志的本地缓冲（P0 / LogPanel 数据源）。
 *
 * 后端经 WebSocket 下发 `server_log` 事件，由 useAgent 转发到此处；
 * LogPanel 直接订阅该响应式数组做实时渲染。保留最近 MAX 条，避免无限增长。
 */
import { reactive } from "vue";

export interface ServerLogEntry {
  id: number;
  level: string;
  message: string;
  timestamp: string;
}

export const serverLogs = reactive<ServerLogEntry[]>([]);

let seq = 0;
const MAX = 500;

/** 追加一条后端日志（由 useAgent 在收到 server_log 事件时调用）。 */
export function pushServerLog(level: string, message: string, timestamp?: string): void {
  serverLogs.push({
    id: seq++,
    level: level || "info",
    message: message || "",
    timestamp: timestamp || new Date().toISOString(),
  });
  if (serverLogs.length > MAX) {
    serverLogs.splice(0, serverLogs.length - MAX);
  }
}

/** 清空本地日志缓冲（不影响后端落盘文件）。 */
export function clearServerLogs(): void {
  serverLogs.splice(0, serverLogs.length);
}
