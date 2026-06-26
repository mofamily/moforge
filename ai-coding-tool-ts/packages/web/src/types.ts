export interface WSMessage {
  type: "text" | "tool_start" | "tool_end" | "error" | "done" | "connected";
  content?: string;
  toolName?: string;
  result?: unknown;
  message?: string;
  sessionId?: string;
  clientId?: string;
}
