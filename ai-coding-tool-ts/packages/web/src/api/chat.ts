import type { WSMessage } from "../types";
import type { ChatMessage } from "../stores/chat";

export interface ChatSendResponse {
  sessionId: string;
  status: "accepted";
  message: string;
}

export interface TaskStateSnapshot {
  plan: {
    id: string;
    sessionId: string;
    status: string;
    currentStepIndex: number;
    stepsCount: number;
    startedAt?: string;
    completedAt?: string;
  } | null;
  steps: Array<{
    id: string;
    plan_id: string;
    step_index: number;
    title: string;
    description: string;
    status: "pending" | "running" | "completed" | "failed" | "skipped";
    safety: "safe" | "risky" | "dangerous";
    complexity: "simple" | "moderate" | "complex";
    dependencies_json: string;
    tool_calls_json: string;
    result_summary: string;
    error_message?: string;
  }>;
  toolCalls: Array<{
    id: string;
    step_id: string;
    plan_id: string;
    tool_name: string;
    request_json: string;
    response_json: string;
    status: string;
    duration_ms?: number;
    created_at: string;
  }>;
}

export const chatApi = {
  getMessages: async (sessionId: string): Promise<ChatMessage[]> => {
    const res = await fetch(`/api/chat/messages?sessionId=${encodeURIComponent(sessionId)}`);
    if (!res.ok) throw new Error("Failed to load messages");
    return res.json();
  },
  getTaskState: async (sessionId: string): Promise<TaskStateSnapshot> => {
    const res = await fetch(`/api/chat/task-state?sessionId=${encodeURIComponent(sessionId)}`);
    if (!res.ok) throw new Error("Failed to load task state");
    return res.json();
  },
};

export function createChatWS(sessionId: string): {
  ws: WebSocket;
  wsReady: Promise<void>;
  onEvent: (handler: (msg: WSMessage) => void) => void;
  offEvent: (handler: (msg: WSMessage) => void) => void;
  sendCancel: () => void;
  close: () => void;
} {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${protocol}//${location.host}/ws/chat?sessionId=${sessionId}`;
  const ws = new WebSocket(wsUrl);

  let wsClosed = false;
  let resolveReady: () => void;
  let rejectReady: (err: Error) => void;
  const wsReady = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  const handlers = new Set<(msg: WSMessage) => void>();

  ws.addEventListener("open", () => {
    // 等待服务器发送 connected 确认后 resolve
  });

  ws.addEventListener("message", (event) => {
    const msg: WSMessage = JSON.parse(event.data);
    if (msg.type === "connected") {
      resolveReady();
    }
    handlers.forEach((h) => h(msg));
  });

  ws.addEventListener("error", () => {
    rejectReady(new Error("WebSocket connection failed"));
  });

  ws.addEventListener("close", () => {
    wsClosed = true;
    rejectReady(new Error("WebSocket closed before ready"));
    // 通知所有 handler WS 已关闭，以便上层兜底重置状态
    handlers.forEach((h) => h({ type: "close" } as WSMessage));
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

  return { ws, wsReady, onEvent, offEvent, sendCancel, close };
}
