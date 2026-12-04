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
  // #265（二次审查 P2-4）：抖动连接（连上几秒即断）每次 connected 都清零 → 重试预算永不耗尽，
  // 界面长期停在 reconnecting。改为「稳定连接才清零」+ 指数退避 + 总退避时长上限。
  const STABLE_CONNECT_MS = 5000;        // 连上后存活超过 5s 才算真正恢复
  const MAX_RECONNECT_DELAY = 15000;     // 单次退避封顶 15s
  const MAX_TOTAL_RECONNECT_MS = 60000;  // 累计退避超过 60s 判失败
  let reconnectTotalMs = 0;
  let stableTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 创建 whenReady Promise 及其 resolve/reject 句柄，供 connect 后由服务器 connected 消息 resolve。
 */
  function makeReady() {
    wsReady = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    // #257（二次审查 P1）：每次重连都会 makeReady() 生成新一代 Promise，
    // 上层只 await 过第一代（withTimeout 挂了 catch）；最后一代在重连耗尽时被 reject，
    // 没有任何消费者 → 浏览器 Unhandled Promise Rejection（Electron 下可致命）。
    // 这里挂一个 no-op catch 吸收「无人消费的 reject」，不改变外部 await 的行为。
    void wsReady.catch(() => undefined);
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
        // #252 + #265：只有「稳定存活 STABLE_CONNECT_MS」才清零预算。
        // 抖动连接在该定时器触发前就 close → close 处理器取消定时器、预算保留，最终能判失败。
        if (stableTimer) clearTimeout(stableTimer);
        stableTimer = setTimeout(() => {
          reconnectAttempts = 0;
          reconnectTotalMs = 0;
          stableTimer = null;
        }, STABLE_CONNECT_MS);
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
        // #245（扫描 P0-5）：主动关闭**不发 close 事件**。
        // 旧实现无论 done/task_pause/cancel 后的主动 close，都广播 {type:"close"}，
        // 上层 useAgent 的 close 分支据此调 convergeDeadRun → 把「已暂停/已完成」覆盖成
        // 「连接已断开 + 任务结束」的红色错误（用户看到正常暂停却冒出断连报错）。
        // 主动关闭的终态分支（done/pause/cancel/error）已各自完成全部收敛，无需再广播；
        // 真正需要兜底收敛的是「意外断连」——仍走下方重连/close 路径。
        return;
      }
      // 意外断开：抖动连接未达稳定阈值，取消其「清零预算」定时器（#265）。
      if (stableTimer) { clearTimeout(stableTimer); stableTimer = null; }
      // 指数退避 + 总时长上限：既能快速恢复偶发瞬断，又能对持续抖动/不可达收敛。
      const delay = Math.min(RECONNECT_DELAY * 2 ** reconnectAttempts, MAX_RECONNECT_DELAY);
      if (reconnectAttempts < MAX_RECONNECT && reconnectTotalMs + delay <= MAX_TOTAL_RECONNECT_MS) {
        reconnectAttempts++;
        reconnectTotalMs += delay;
        handlers.forEach((h) =>
          h({ type: "reconnecting", attempt: reconnectAttempts } as WSMessage),
        );
        // #272（三轮审查 P2）：调度前先清旧 timer——陈旧 socket 的延迟 close 事件若在新 socket
        // connected 之后才到，会二次调度 connect 并覆盖句柄，导致旧 timer 无法被 close() 清理。
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        reconnectTimer = setTimeout(connect, delay);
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
    if (stableTimer) { clearTimeout(stableTimer); stableTimer = null; }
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

