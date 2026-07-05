import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "http";
import type { IncomingMessage } from "http";
import { agentService } from "../services/agent-service.js";
import type { WSMessage } from "../types/index.js";

const clients = new Map<string, Set<WebSocket>>();

export function setupWebSocket(httpServer: Server) {
  const wss = new WebSocketServer({ server: httpServer, path: "/ws/chat" });

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    const url = new URL(req.url || "/", `http://${req.headers.host}`);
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

    const eventHandler = (sid: string, msg: WSMessage) => {
      if (sid === sessionId && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    };

    agentService.on("agentEvent", eventHandler);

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
