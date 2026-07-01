/**
 * WebSocket 消息处理器
 *
 * 协议设计：
 *
 * 客户端 -> 服务端:
 *   { type: "chat", id: "uuid", content: "用户消息", config: {...} }
 *   { type: "cancel" }
 *   { type: "tool_approval_response", approved: true|false }
 *
 * 服务端 -> 客户端:
 *   { type: "text", content: "流式文本增量" }
 *   { type: "tool_start", toolName: "...", params: {...} }
 *   { type: "tool_end", toolName: "...", result: {...} }
 *   { type: "tool_approval_request", message: "审批描述" }
 *   { type: "error", message: "错误信息" }
 *   { type: "done" }
 */

import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "http";
import { AgentBridge, type BridgeConfig } from "../agent-bridge";

interface WsMessage {
  type: "chat" | "cancel" | "tool_approval_response";
  id?: string;
  content?: string;
  config?: BridgeConfig;
  approved?: boolean;
}

const activeAgents = new Map<WebSocket, { bridge: AgentBridge; currentId: string | null }>();

export function setupWebSocket(server: Server): void {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws: WebSocket) => {
    const bridge = new AgentBridge();
    activeAgents.set(ws, { bridge, currentId: null });

    ws.on("message", async (data: Buffer) => {
      let msg: WsMessage;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        ws.send(JSON.stringify({ type: "error", message: "消息格式无效" }));
        return;
      }

      if (msg.type === "cancel") {
        bridge.cancel();
        ws.send(JSON.stringify({ type: "done" }));
        return;
      }

      if (msg.type === "tool_approval_response") {
        const entry = activeAgents.get(ws);
        if (entry) {
          entry.bridge.resolveApproval(msg.approved !== false);
        }
        return;
      }

      if (msg.type === "chat" && msg.content && msg.config) {
        const entry = activeAgents.get(ws);
        if (entry) {
          entry.currentId = msg.id || null;
        }

        await bridge.run(msg.content, msg.config, (event) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ ...event, id: msg.id }));
          }
        });
      }
    });

    ws.on("close", () => {
      bridge.cancel();
      activeAgents.delete(ws);
    });

    ws.on("error", () => {
      bridge.cancel();
      activeAgents.delete(ws);
    });
  });
}
