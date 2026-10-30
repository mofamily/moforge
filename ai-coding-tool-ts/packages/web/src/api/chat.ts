/**
 * Chat。
 *
 * 导出符号：chatApi, createChatWS。
 */
import type { WSMessage } from "../types";
import type { ChatMessage } from "../types/chat";
import { getAuthHeaders, getAuthQuery } from "./auth";

/**
 * 发送聊天消息后服务器的即时响应（仅表示已受理，不等于生成完成）。
 */
import type { ChatSendResponse, TaskStateSnapshot } from "./chat-types";
export type { ChatSendResponse, TaskStateSnapshot } from "./chat-types";

/**
 * 任务（计划）运行时状态的完整快照，由后端一次性下发。
 *
 * 包含当前计划、其下所有步骤以及每个步骤产生的工具调用明细，
 * 用于前端渲染任务面板与工具调用卡片。
 */

/**
 * 聊天相关接口：拉取历史消息、拉取任务状态快照。
 */
export const chatApi = {
  /** 按会话 id 拉取全部历史聊天消息 */
  getMessages: async (sessionId: string): Promise<ChatMessage[]> => {
    const res = await fetch(`/api/chat/messages?sessionId=${encodeURIComponent(sessionId)}`, {
      headers: { ...getAuthHeaders() },
    });
    if (!res.ok) throw new Error("Failed to load messages");
    return res.json();
  },
  /** 按会话 id 拉取当前任务的完整状态快照 */
  getTaskState: async (sessionId: string): Promise<TaskStateSnapshot> => {
    const res = await fetch(`/api/chat/task-state?sessionId=${encodeURIComponent(sessionId)}`, {
      headers: { ...getAuthHeaders() },
    });
    if (!res.ok) throw new Error("Failed to load task state");
    return res.json();
  },
  /** §3.1 设置某会话的服务端队列策略（serial / drop_oldest / priority / reject）与可选容量上限 */
  setQueuePolicy: async (
    sessionId: string,
    policy: string,
    maxQueue?: number,
  ): Promise<{ ok: boolean; policy: string; maxQueue?: number; queueDepth?: number }> => {
    const res = await fetch(`/api/chat/queue-policy`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({ sessionId, policy, maxQueue }),
    });
    if (!res.ok) throw new Error("设置队列策略失败");
    return res.json();
  },
  /** §3.1 清空某会话的服务端排队消息（不中断在途任务） */
  clearBackendQueue: async (sessionId: string): Promise<{ ok: boolean }> => {
    const res = await fetch(`/api/chat/clear-queue`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({ sessionId }),
    });
    if (!res.ok) throw new Error("清空服务端队列失败");
    return res.json();
  },
};

/**
 * 创建与后端的聊天 WebSocket 长连接，用于实时接收 Agent 流式事件。
 *
 * 连接就绪前需等待服务器下发 `connected` 消息；若等待期间连接断开，
 * 会自动尝试重连（最多 5 次），仅当所有重连均失败才 reject。返回的句柄
 * 提供事件订阅、取消任务、关闭能力与 `whenReady()` 就绪等待。
 *
 * @param sessionId 要订阅的会话 id
 * @returns 包含原生 ws、事件收发/关闭方法与 whenReady() 的句柄
 */
export function createChatWS(sessionId: string): {
  ws: WebSocket;
  whenReady: () => Promise<void>;
  onEvent: (handler: (msg: WSMessage) => void) => void;
  offEvent: (handler: (msg: WSMessage) => void) => void;
  sendCancel: () => void;
  sendRaw: (obj: unknown) => boolean;
  close: () => void;
} {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${protocol}//${location.host}/ws/chat?sessionId=${sessionId}${getAuthQuery()}`;

  const handlers = new Set<(msg: WSMessage) => void>();
  let ws: WebSocket | null = null;
  let wsReady: Promise<void>;
  let resolveReady: () => void;
  let rejectReady: (err: Error) => void;
  let closedByUser = false;
  let reconnectAttempts = 0;
  const MAX_RECONNECT = 5;
  const RECONNECT_DELAY = 1500;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 创建 whenReady Promise 及其 resolve/reject 句柄，供 connect 后由服务器 connected 消息 resolve。
 */
  function makeReady() {
    wsReady = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
  }

/**
 * 建立 WebSocket 连接：new WebSocket 后注册 open/message/error/close 监听；收到 connected 标记就绪，意外断开时自动重连（最多 5 次）。
 */
  function connect() {
    makeReady();
    const socket = new WebSocket(wsUrl);
    ws = socket;

    socket.addEventListener("open", () => {
      // 等待服务器发送 connected 确认后 resolve
    });

    socket.addEventListener("message", (event) => {
      let msg: WSMessage;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.type === "connected") {
        resolveReady();
      }
      handlers.forEach((h) => h(msg));
    });

    socket.addEventListener("error", () => {
      // WebSocket 错误通常紧接着触发 close，重连逻辑统一在 close 处理（最多重试 5 次）。
      // 此处仅做可见化日志便于排查，不在此 reject，避免与 close 的重连竞争导致误报。
      if (!closedByUser) {
        console.warn("[chat-ws] WebSocket 连接出错，将尝试自动重连（失败会通知上层）");
      }
    });

    socket.addEventListener("close", () => {
      if (closedByUser) {
        // 用户主动关闭：不再重连，通知上层兜底清理
        handlers.forEach((h) => h({ type: "close" } as WSMessage));
        return;
      }
      // 意外断开：尝试自动重连（#113）
      if (reconnectAttempts < MAX_RECONNECT) {
        reconnectAttempts++;
        handlers.forEach((h) =>
          h({ type: "reconnecting", attempt: reconnectAttempts } as WSMessage),
        );
        reconnectTimer = setTimeout(connect, RECONNECT_DELAY);
      } else {
        rejectReady(new Error("WebSocket 连接已断开，重连失败"));
        handlers.forEach((h) => h({ type: "close" } as WSMessage));
      }
    });
  }

  connect();

/**
 * 订阅 WebSocket 消息事件（加入 handlers 集合）。
 * @param handler 消息回调
 */
  function onEvent(handler: (msg: WSMessage) => void) {
    handlers.add(handler);
  }

/**
 * 取消订阅 WebSocket 消息事件（从 handlers 集合移除）。
 * @param handler 消息回调
 */
  function offEvent(handler: (msg: WSMessage) => void) {
    handlers.delete(handler);
  }

/**
 * 向前端发送取消指令：连接可用时 ws.send({type:'cancel'})。
 */
  function sendCancel() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "cancel" }));
    }
  }

  /**
   * 透传任意 JSON 对象（确认结果等）。
   * @returns 是否实际发出：连接不可用时返回 false（供调用方决定是否保留 UI 态以便重试），
   *          避免「消息静默丢弃但 UI 已清空」导致的挂起（m1）。
   */
  function sendRaw(obj: unknown): boolean {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

/**
 * 主动关闭连接：标记 closedByUser、清除重连定时器并关闭底层 ws。
 */
  function close() {
    closedByUser = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    ws?.close();
  }

  return {
    get ws() {
      return ws!;
    },
    whenReady: () => wsReady,
    onEvent,
    offEvent,
    sendCancel,
    sendRaw,
    close,
  };
}

