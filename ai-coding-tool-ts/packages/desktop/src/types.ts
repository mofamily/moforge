export interface ActiveToolCall {
  id: string;
  name: string;
  params?: unknown;
  riskLevel: string;
  requiresApproval: boolean;
  status: "pending" | "running" | "success" | "error" | "awaiting_approval";
  result?: unknown;
}

export interface PendingConfirmation {
  confirmId: string;
  message: string;
  toolName?: string;
  riskLevel?: string;
}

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
