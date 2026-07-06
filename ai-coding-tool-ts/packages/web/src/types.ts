export interface WSMessage {
  type:
    | "text" | "tool_start" | "tool_end" | "error" | "done" | "connected"
    | "context_hint"
    | "intent_analyzed" | "plan_created"
    | "confirm_required" | "step_started" | "step_completed" | "step_failed"
    | "execution_completed" | "execution_suggestion"
    | "task_plan" | "task_step" | "task_done" | "task_pause" | "task_plan_confirm" | "file_changed" | "close";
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
  planId?: string;
  stepIndex?: number;
  stepDescription?: string;
  error?: string;
  safety?: string;
  reason?: string;
  summary?: string;
  steps?: { id: string; index?: number; title: string; description?: string; status?: string; safety?: string; complexity?: string; dependencies?: string[] }[];
  stepId?: string;
  status?: string;
  detail?: string;
  filePath?: string;
  stepsCount?: number;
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

export interface ChatInputImage {
  id: string;
  file: File;
  dataUrl: string;
}

export type VisionContent =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } };

export interface PendingConfirmation {
  confirmId: string;
  message: string;
  toolName?: string;
  riskLevel?: string;
}
