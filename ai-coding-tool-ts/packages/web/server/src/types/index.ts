export interface ChatRequest {
  sessionId: string;
  message: string;
}

export interface ChatResponse {
  sessionId: string;
  messageId: string;
  content: string;
}

export interface SessionInfo {
  id: string;
  name: string;
  model: string;
  projectPath: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectInfo {
  rootPath: string;
  name: string;
  type: string;
}

export interface ProviderConfig {
  id: string;
  name: string;
  baseURL: string;
  apiKey: string;
  model: string;
  description?: string;
}

export interface AppConfig {
  providers: ProviderConfig[];
  activeProvider: string;
  maxTurns: number;
  toolTimeout: number;
  fontSize: number;
  theme: "dark" | "light";
}

export interface WSMessage {
  type: "text" | "tool_start" | "tool_end" | "error" | "done" | "confirm_required" | "context_hint"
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
  hint?: { label: string; topics: string[]; turnCount: number; keyFactCount: number };
  planId?: string;
  steps?: { id: string; index?: number; title: string; description?: string; status?: string; safety?: string; complexity?: string; dependencies?: string[] }[];
  stepId?: string;
  stepIndex?: number;
  stepDescription?: string;
  status?: string;
  detail?: string;
  reason?: string;
  summary?: string;
  filePath?: string;
}
