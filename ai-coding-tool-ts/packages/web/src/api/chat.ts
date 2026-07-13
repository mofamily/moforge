import type { WSMessage } from "../types";
import type { ChatMessage } from "../stores/chat";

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
}

/**
 * 聊天相关接口：拉取历史消息、拉取任务状态快照。
 */
export const chatApi = {
  /** 按会话 id 拉取全部历史聊天消息 */
  getMessages: async (sessionId: string): Promise<ChatMessage[]> => {
    const res = await fetch(`/api/chat/messages?sessionId=${encodeURIComponent(sessionId)}`);
    if (!res.ok) throw new Error("Failed to load messages");
    return res.json();
  },
  /** 按会话 id 拉取当前任务的完整状态快照 */
  getTaskState: async (sessionId: string): Promise<TaskStateSnapshot> => {
    const res = await fetch(`/api/chat/task-state?sessionId=${encodeURIComponent(sessionId)}`);
    if (!res.ok) throw new Error("Failed to load task state");
    return res.json();
  },
};

/**
 * 创建与后端的聊天 WebSocket 长连接，用于实时接收 Agent 流式事件。
 *
 * 连接就绪前需等待服务器下发 `connected` 消息（见 `wsReady`），
 * 连接在未就绪前被关闭会 reject。返回的句柄提供事件订阅、取消任务与关闭能力。
 *
 * @param sessionId 要订阅的会话 id
 * @returns 包含原生 ws、就绪 Promise 及事件收发/关闭方法的句柄
 */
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
