import type { WSMessage } from "../types";
import type { ChatMessage } from "../types/chat";
import { getAuthHeaders, getAuthQuery } from "./auth";

/**
 * 发送聊天消息后服务器的即时响应（仅表示已受理，不等于生成完成）。
 */
export interface ChatSendResponse {
  /** 归属的会话 id */
  sessionId: string;
  /** 受理状态，固定为 "accepted" */
  status: "accepted";
  /** 服务端回执信息 */
  message: string;
}

/**
 * 任务（计划）运行时状态的完整快照，由后端一次性下发。
 *
 * 包含当前计划、其下所有步骤以及每个步骤产生的工具调用明细，
 * 用于前端渲染任务面板与工具调用卡片。
 */
export interface TaskStateSnapshot {
  /** 当前计划；若无进行中的计划则为 null */
  plan: {
    /** 计划唯一标识 */
    id: string;
    /** 所属会话 id */
    sessionId: string;
    /** 计划整体状态（字符串透传后端） */
    status: string;
    /** 当前正在执行的步骤下标 */
    currentStepIndex: number;
    /** 步骤总数 */
    stepsCount: number;
    /** 开始时间（ISO 字符串，可选） */
    startedAt?: string;
    /** 完成时间（ISO 字符串，可选） */
    completedAt?: string;
  } | null;
  /** 计划下的全部步骤列表 */
  steps: Array<{
    /** 步骤唯一标识 */
    id: string;
    /** 所属计划 id */
    plan_id: string;
    /** 步骤序号 */
    step_index: number;
    /** 步骤标题 */
    title: string;
    /** 步骤描述 */
    description: string;
    /** 步骤执行状态 */
    status: "pending" | "running" | "completed" | "failed" | "skipped";
    /** 安全等级：安全 / 有风险 / 危险 */
    safety: "safe" | "risky" | "dangerous";
    /** 复杂度：简单 / 适中 / 复杂 */
    complexity: "simple" | "moderate" | "complex";
    /** 依赖关系（JSON 字符串，需解析） */
    dependencies_json: string;
    /** 工具调用记录（JSON 字符串，需解析） */
    tool_calls_json: string;
    /** 结果摘要 */
    result_summary: string;
    /** 失败时的错误信息（可选） */
    error_message?: string;
    /** 父步骤 id（用于子任务嵌套，可选） */
    parent_step_id?: string | null;
    /** 嵌套深度（可选） */
    depth?: number;
    /** 关联文件路径（可选） */
    path?: string;
  }>;
  /** 所有工具调用明细 */
  toolCalls: Array<{
    /** 工具调用唯一标识 */
    id: string;
    /** 所属步骤 id */
    step_id: string;
    /** 所属计划 id */
    plan_id: string;
    /** 工具名称（如 read_file、exec 等） */
    tool_name: string;
    /** 请求参数（JSON 字符串，需解析） */
    request_json: string;
    /** 响应结果（JSON 字符串，需解析） */
    response_json: string;
    /** 调用状态（字符串透传后端） */
    status: string;
    /** 耗时（毫秒，可选） */
    duration_ms?: number;
    /** 创建时间（ISO 字符串） */
    created_at: string;
  }>;
  /** §S1/L1：后台 agent 是否有挂起（未解决）的 HITL 中断；直接模式（无 plan）中断也依赖此字段驱动卡片恢复 */
  hasPendingInterrupt?: boolean;
  /** §L7：后台 agent 是否处于主运行循环进行中（thinking/acting，含挂起中断态）；用于「无 plan、无挂起中断的纯运行态」切回时重建 WS 订阅实时刷新 UI */
  isRunning?: boolean;
  /** 简单任务标记：无 Plan 但已在本会话完成过一次助手回复（H5，§18.6.5） */
  simpleTaskDone?: boolean;
}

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

  function makeReady() {
    wsReady = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
  }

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

  function onEvent(handler: (msg: WSMessage) => void) {
    handlers.add(handler);
  }

  function offEvent(handler: (msg: WSMessage) => void) {
    handlers.delete(handler);
  }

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
