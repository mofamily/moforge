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
  hint?: { label: string; topics: string[]; turnCount: number; keyFactCount: number };
  steps?: { id: string; title: string; status: string }[];
  stepId?: string;
  status?: string;
  detail?: string;
  filePath?: string;
}
