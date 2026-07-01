export interface WSMessage {
  type: "text" | "tool_start" | "tool_end" | "tool_approval_request" | "error" | "done" | "connected";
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
}
