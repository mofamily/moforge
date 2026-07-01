export interface WSMessage {
  type:
    | "text" | "tool_start" | "tool_end" | "error" | "done" | "connected"
    | "context_hint"
    | "intent_analyzed" | "plan_created"
    | "confirm_required" | "step_started" | "step_completed" | "step_failed"
    | "execution_completed" | "execution_suggestion"
    | "task_plan" | "task_step" | "task_done" | "file_changed";
  content?: string;
  toolName?: string;
  toolCallId?: string;
  params?: unknown;
  riskLevel?: string;
  requiresApproval?: boolean;
  result?: unknown;
  message?: string;
  confirmId?: string;
  sessionId?: string;
  clientId?: string;
  hint?: { label: string; topics: string[]; turnCount: number; keyFactCount: number };
  stepIndex?: number;
  stepDescription?: string;
  error?: string;
  safety?: string;
  reason?: string;
  summary?: string;
  steps?: { id: string; title: string; status: string }[];
  stepId?: string;
  status?: string;
  detail?: string;
  filePath?: string;
}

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
