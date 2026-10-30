/**
 * 跨所有会话的 Token 统计（能力 C 层2，§4.4）。
 */
export interface TotalTokenStat {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** distinct session_id 数 */
  sessions: number;
  turns: number;
  llmCalls: number;
  toolCalls: number;
  costUsd: number;
}
