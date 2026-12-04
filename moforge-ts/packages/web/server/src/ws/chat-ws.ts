/**
 * Chat ws。
 *
 * 导出符号：setupWebSocket。
 */
import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "http";
import type { IncomingMessage } from "http";
import { agentService } from "../services/agent-service.js";
import type { WSMessage } from "../types/index.js";
import { verifyWsToken } from "../auth.js";
import { logger, loggerEvents } from "../logger.js";

/**
 * WebSocket 客户端表：sessionId -> 该会话下所有连接的 WebSocket 集合。
 * 一个会话可同时被多个前端标签页连接，事件需广播给全部连接。
 */
const clients = new Map<string, Set<WebSocket>>();

/**
 * 传输层心跳间隔（毫秒）。F7：业务层已有 plan 期 heartbeat 事件（用于前端「仍在思考」占位），
 * 但那是应用层心跳，不负责清理僵尸连接。此处是传输层 ping/pong，定期剔除已断开但
 * 未触发 close 的死连接（如笔记本合盖、网络闪断），避免 clients 表与文件描述符泄漏。
 */
const HEARTBEAT_INTERVAL = 30_000;

/**
 * 初始化 WebSocket 服务并挂载到 HTTP server 的 /ws/chat 路径。
 *
 * 负责：连接登记、把 AgentService 的 agentEvent 转发给对应会话的客户端、
 * 接收客户端指令（取消 / 工具确认 / HITL 中断响应）、连接关闭时的清理，
 * 以及传输层 ping/pong 保活（F7）。
 *
 * 鉴权（F3）：通过 `verifyClient` 在 WebSocket 升级阶段即校验令牌，未授权直接拒绝握手。
 *
 * @param httpServer 由 Express 创建的 HTTP server
 */
export function setupWebSocket(httpServer: Server) {
  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws/chat",
    // F3：升级阶段鉴权；verifyWsToken 在未配置 AUTH_TOKEN 时一律放行（默认本地优先）。
    verifyClient: (info, cb) => {
      cb(verifyWsToken(info.req as IncomingMessage));
    },
  });

  // F7：传输层心跳保活——定时标记 isAlive=false 并 ping；未回应 pong 的连接判定为死连接并终止。
  const heartbeat = setInterval(() => {
    wss.clients.forEach((socket) => {
      const ws = socket as WebSocket & { isAlive?: boolean };
      if (ws.isAlive === false) {
        ws.terminate();
        return;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        // ping 失败说明连接已坏，下一轮会被 terminate 清理
      }
    });
  }, HEARTBEAT_INTERVAL);
  // 不阻止进程退出：仅作为已建立连接的保活机制
  heartbeat.unref();
  // 服务关闭时清理定时器，避免句柄泄漏
  httpServer.on("close", () => clearInterval(heartbeat));

  // #23 修复：每建立一个 WS 连接都会在单例 agentService 上注册一个 "agentEvent" 监听器（见下方 connection 回调）。
  // 多标签页 / 频繁重连时，监听器数量可能超过 EventEmitter 默认的 10 个上限，触发
  // "MaxListenersExceededWarning: Possible EventEmitter memory leak detected"。连接关闭时虽已通过
  // agentService.off(...) 移除，但高并发瞬时连接仍可能短暂越界。这里将单例 agentService 的监听器上限放开
  // （0 = 不限制），因为监听器生命周期与连接严格配对（建连 on / 断连 off），不会真正泄漏。
  agentService.setMaxListeners(0);

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    // F7：新连接标记为存活；收到 pong 复位为存活
    (ws as WebSocket & { isAlive?: boolean }).isAlive = true;
    ws.on("pong", () => {
      (ws as WebSocket & { isAlive?: boolean }).isAlive = true;
    });

    const url = new URL(req.url || "/", `http://${req.headers.host}`);
    // sessionId 从查询参数取，缺省 "default"；clientId 用时间戳保证同会话多连接唯一
    const sessionId = url.searchParams.get("sessionId") || "default";
    const clientId = `${sessionId}-${Date.now()}`;

    if (!clients.has(sessionId)) {
      clients.set(sessionId, new Set());
    }
    clients.get(sessionId)!.add(ws);

    ws.send(JSON.stringify({
      type: "connected",
      sessionId,
      clientId,
      message: "WebSocket connection established",
    }));

    // 仅把属于本会话且连接仍打开的事件转发给当前 socket
    const eventHandler = (sid: string, msg: WSMessage) => {
      if (sid === sessionId && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    };

    agentService.on("agentEvent", eventHandler);

    // §S1：连接建立后若本会话有挂起的 HITL 中断，主动补发给前端恢复卡片
    // （避免「切会话再切回」后中断卡丢失、agent 永久挂起）。
    // 必须在 on("agentEvent") 注册之后调用：replayPendingInterrupt 会同步 emit("agentEvent")，
    // 若在注册前调用，本 socket 尚未订阅，补发事件会丢失。
    // #248 (scan P0-4): interrupt replay is not best-effort - failure leaves core awaitInterrupt pending forever.
    // Log it, retry briefly, then emit an explicit error event so the UI can tell the user to reconnect/retry.
    const replayInterrupt = (): boolean => {
      // #258（二次审查 P1-1）：replayPendingInterrupt 现在返回「是否真正处理完毕」，
      // 只有抛异常才走到 catch 返回 false → #248 的 500ms 重试与 server_log 才真正生效。
      try {
        return agentService.replayPendingInterrupt(sessionId);
      } catch (err) {
        logger.error("ws", `replayPendingInterrupt failed session=${sessionId}`, err);
        return false;
      }
    };
    if (!replayInterrupt()) {
      setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (!replayInterrupt()) {
          ws.send(JSON.stringify({
            type: "server_log",
            level: "error",
            // #258：不再误导「刷新即可」——孤儿中断在 replay 内已走诚实告警；
            // 这里仅在 replay 连续抛异常（DB 亦不可用）时兜底，如实告知需重新发起。
            message: "挂起的授权确认恢复失败，本轮任务可能已中断，请重新发送消息。",
            timestamp: new Date().toISOString(),
          }));
        }
      }, 500);
    }

    // 客户端 -> 服务端 指令分发：取消、工具确认、HITL 中断响应
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === "cancel") {
          agentService.cancelAgent(sessionId);
        }
        // 统一中断-恢复（决策①，§4.6）：用户对各中断的响应，解锁 core 挂起的 Promise 并回流 LLM 重推理
        if (msg.type === "interrupt_result") {
          agentService.resolveInterrupt(sessionId, msg.interruptId, msg.result);
        }
        // #24 实时注入（运行中指定发送）：把用户补充信息推给 Agent，并入下一轮上下文重新推理
        if (msg.type === "inject") {
          const ok = agentService.injectMessage(sessionId, msg.content);
          ws.send(JSON.stringify({ type: "inject_ack", ok: !!ok, content: msg.content }));
        }
        // 信任管理（§4.8.2）：列出/收回「记住的授权」
        if (msg.type === "trust_list") {
          ws.send(JSON.stringify({
            type: "trust_list",
            grants: agentService.listTrustGrants(sessionId),
          }));
        }
        if (msg.type === "trust_revoke") {
          if (msg.toolName && msg.riskClass) {
            agentService.revokeTrustGrant(sessionId, msg.toolName, msg.riskClass);
          }
          ws.send(JSON.stringify({
            type: "trust_list",
            grants: agentService.listTrustGrants(sessionId),
          }));
        }
      } catch {
        // ignore malformed messages
      }
    });

    // 连接关闭：移除事件监听，并清理 clients 表中该 socket；会话无连接后整体删除
    ws.on("close", () => {
      agentService.off("agentEvent", eventHandler);
      const sessionClients = clients.get(sessionId);
      if (sessionClients) {
        sessionClients.delete(ws);
        if (sessionClients.size === 0) {
          clients.delete(sessionId);
        }
      }
    });

    ws.on("error", () => {
      agentService.off("agentEvent", eventHandler);
    });
  });

  logger.info("ws", `WebSocket 服务已初始化（/ws/chat，心跳 ${HEARTBEAT_INTERVAL}ms）`);

  // P0：把后端运行时日志实时广播为 server_log 事件，供前端 LogPanel 展示。
  // 日志无会话归属，向所有已连接客户端广播（连接不可用时静默跳过）。
  loggerEvents.on("log", (entry: { level: string; scope: string; message: string; timestamp: string }) => {
    const payload = JSON.stringify({
      type: "server_log",
      level: entry.level,
      message: entry.message,
      timestamp: entry.timestamp,
    });
    for (const set of clients.values()) {
      for (const ws of set) {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(payload);
          } catch {
            /* 单连接发送失败不影响其他连接 */
          }
        }
      }
    }
  });
}
