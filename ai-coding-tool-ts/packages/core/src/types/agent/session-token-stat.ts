/**
 * 每会话 Token 统计（能力 C 层2，§4.4）。
 */
export interface SessionTokenStat {
  sessionId: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** 该会话 llm_response 条数（= 轮次） */
  turns: number;
  /** 该会话 llm_response 条数 */
  llmCalls: number;
  /** 该会话 tool 条数 */
  toolCalls: number;
  costUsd: number;
}
