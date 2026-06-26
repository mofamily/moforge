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
  type: "text" | "tool_start" | "tool_end" | "error" | "done";
  content?: string;
  toolName?: string;
  result?: unknown;
  message?: string;
}
