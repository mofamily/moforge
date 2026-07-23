import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "http";
import type { IncomingMessage } from "http";
import { agentService } from "../services/agent-service.js";
import type { WSMessage } from "../types/index.js";

/**
 * WebSocket 客户端表：sessionId -> 该会话下所有连接的 WebSocket 集合。
 * 一个会话可同时被多个前端标签页连接，事件需广播给全部连接。
 */
const clients = new Map<string, Set<WebSocket>>();

/**
 * 初始化 WebSocket 服务并挂载到 HTTP server 的 /ws/chat 路径。
 *
 * 负责：连接登记、把 AgentService 的 agentEvent 转发给对应会话的客户端、
 * 接收客户端指令（取消 / 工具确认 / HITL 中断响应）、以及连接关闭时的清理。
 *
 * @param httpServer 由 Express 创建的 HTTP server
 */
export function setupWebSocket(httpServer: Server) {
  const wss = new WebSocketServer({ server: httpServer, path: "/ws/chat" });

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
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
    try {
      agentService.replayPendingInterrupt(sessionId);
    } catch {
      /* best-effort，中断恢复失败不影响正常连接 */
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
}
