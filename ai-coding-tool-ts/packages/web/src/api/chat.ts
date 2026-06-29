import type { WSMessage } from "../types";
import type { ChatMessage } from "../stores/chat";

export interface ChatSendResponse {
  sessionId: string;
  status: "accepted";
  message: string;
}

export const chatApi = {
  getMessages: async (sessionId: string): Promise<ChatMessage[]> => {
    const res = await fetch(`/api/chat/messages?sessionId=${encodeURIComponent(sessionId)}`);
    if (!res.ok) throw new Error("Failed to load messages");
    return res.json();
  },
};

export function createChatWS(sessionId: string): {
  ws: WebSocket;
  onEvent: (handler: (msg: WSMessage) => void) => void;
  offEvent: (handler: (msg: WSMessage) => void) => void;
  sendCancel: () => void;
  close: () => void;
} {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${protocol}//${location.host}/ws/chat?sessionId=${sessionId}`;
  const ws = new WebSocket(wsUrl);

  const handlers = new Set<(msg: WSMessage) => void>();

  ws.addEventListener("message", (event) => {
    const msg: WSMessage = JSON.parse(event.data);
    handlers.forEach((h) => h(msg));
  });

  function onEvent(handler: (msg: WSMessage) => void) {
    handlers.add(handler);
  }

  function offEvent(handler: (msg: WSMessage) => void) {
    handlers.delete(handler);
  }

  function sendCancel() {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "cancel" }));
    }
  }

  function close() {
    ws.close();
  }

  return { ws, onEvent, offEvent, sendCancel, close };
}
