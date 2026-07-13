/**
 * types.ts — 桌面端共享类型定义。
 *
 * 集中定义 Agent 事件流（WSMessage）、工具调用审批（PendingConfirmation）等
 * 跨组件 / store 复用的类型。后端通过 WebSocket 推送的每条消息都符合 WSMessage 形状。
 */

/** ActiveToolCall — 进行中的工具调用详情（含风险等级与审批态）。 */
export interface ActiveToolCall {
  id: string;
  name: string;
  params?: unknown;
  riskLevel: string;
  requiresApproval: boolean;
  status: "pending" | "running" | "success" | "error" | "awaiting_approval";
  result?: unknown;
}

/** PendingConfirmation — 等待用户审批的工具调用信息。 */
export interface PendingConfirmation {
  confirmId: string;
  message: string;
  toolName?: string;
  riskLevel?: string;
}

/** WSMessage — 后端经 WebSocket 推送的事件消息联合类型。 */
export interface WSMessage {
  type: "text" | "tool_start" | "tool_end" | "tool_approval_request" | "error" | "done" | "connected"
    | "task_plan" | "task_step" | "task_done" | "task_pause" | "file_changed" | "context_hint";
  content?: string;
  toolName?: string;
  result?: unknown;
  message?: string;
  sessionId?: string;
  clientId?: string;
  params?: Record<string, unknown>;
  riskLevel?: "safe" | "risky" | "dangerous";
  requiresApproval?: boolean;
  toolCallId?: string;
  confirmId?: string;
  planId?: string;
  steps?: { id: string; index?: number; title: string; description?: string; status?: string; safety?: string; complexity?: string; dependencies?: string[] }[];
  stepId?: string;
  stepIndex?: number;
  status?: string;
  detail?: string;
  reason?: string;
  filePath?: string;
}
