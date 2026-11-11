import { createApp } from "./app.js";
import { authRequired } from "./auth.js";
import { logger } from "./logger.js";
import { getSessionManager } from "@ai-tool/core";

/** 服务监听端口，可由环境变量 PORT 覆盖，默认 3001。强制为 number（http.listen 类型要求）。 */
process.on("uncaughtException", (err) => {
  // #126：EPIPE（stdout/stderr 管道断开，如 dev:web 终端被关闭但进程残留）——logger 已熔断
  // console 输出（仅文件），此处若再 logger.error 会把异常再写回已断管道形成每毫秒风暴、
  // 淹没事件循环导致所有 HTTP 超时（2026-10-13 实锤）。静默返回，进程继续正常服务。
  if ((err as NodeJS.ErrnoException)?.code === "EPIPE") return;
  logger.error("fatal", "未捕获的异常，进程可能不稳定", err);
});
process.on("unhandledRejection", (reason) => {
  logger.error("fatal", "未处理的 Promise 拒绝", reason);
});

const PORT = process.env.PORT ? Number(process.env.PORT) : 3001;
/**
 * 监听地址，可由环境变量 HOST 覆盖。
 * F3：默认仅绑定本机回环 127.0.0.1，外部不可达；
 * 如需跨机访问，请显式设置 HOST=0.0.0.0，并强烈建议同时设置 AUTH_TOKEN 开启鉴权。
 */
const HOST = process.env.HOST || "127.0.0.1";

// 创建应用并启动 HTTP/WebSocket 服务
const { httpServer } = createApp();

/**
 * #191：清理过期的原始事件流（agent_events 每个事件一行，无保留期会无限膨胀）。
 * 只清原始事件；结构化轨迹 agent_trace 与会话总结不受影响。
 */
const EVENT_RETENTION_DAYS = 7;
function pruneEventStream(): void {
  try {
    const pruned = getSessionManager().pruneAgentEvents(EVENT_RETENTION_DAYS);
    if (pruned > 0) {
      logger.info("session", `清理过期 Agent 事件 ${pruned} 条（保留 ${EVENT_RETENTION_DAYS} 天）`);
    }
  } catch (err) {
    logger.warn("session", "清理过期 Agent 事件失败（非致命）", err);
  }
}
pruneEventStream();
setInterval(pruneEventStream, 6 * 60 * 60 * 1000).unref();

httpServer.listen(PORT, HOST, () => {
  // #216：PORT=0 时由系统分配临时端口（桌面端避免与 web dev 的 3001 冲突），取实际端口回传父进程。
  const addr = httpServer.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : PORT;
  const scheme = authRequired ? "（已启用 AUTH_TOKEN 鉴权）" : "（默认仅本机，未启用鉴权）";
  logger.info("server", `running on http://${HOST}:${actualPort} ${scheme}`);
  logger.info("server", `WebSocket ready on ws://${HOST}:${actualPort}`);
  if (HOST === "127.0.0.1") {
    logger.info("server", "仅绑定本机回环，外部不可达。跨机访问请设置 HOST=0.0.0.0 并配置 AUTH_TOKEN。");
  }
  // #216：向 Electron 主进程报告就绪与实际端口。fork 走 process.send，utilityProcess 走 parentPort；
  // 独立运行（web dev / node start）两者皆 undefined，无副作用。
  const ready = { type: "mofang-server-ready", port: actualPort };
  process.send?.(ready);
  (process as unknown as { parentPort?: { postMessage(msg: unknown): void } }).parentPort?.postMessage(ready);
});
