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
 * 接收客户端指令（取消/确认工具/确认计划）、以及连接关闭时的清理。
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

    // 客户端 -> 服务端 指令分发：取消、工具确认、计划确认
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === "cancel") {
          agentService.cancelAgent(sessionId);
        }
        if (msg.type === "confirm_result") {
          agentService.confirmApproval(msg.confirmId, msg.approved);
        }
        if (msg.type === "plan_confirm_result") {
          agentService.approvePlan(sessionId, msg.approved);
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
