export interface WSMessage {
  type:
    | "text" | "tool_start" | "tool_end" | "error" | "done" | "connected"
    | "context_hint"
    | "intent_analyzed" | "plan_created"
    | "confirm_required" | "step_started" | "step_completed" | "step_failed"
    | "execution_completed" | "execution_suggestion";
  content?: string;
  toolName?: string;
  result?: unknown;
  message?: string;
  sessionId?: string;
  clientId?: string;
  hint?: { label: string; topics: string[]; turnCount: number; keyFactCount: number };
  stepIndex?: number;
  stepDescription?: string;
  error?: string;
  safety?: string;
  reason?: string;
  summary?: string;
}
