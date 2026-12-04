/**
 * ContextInfoMeta 类型。
 *
 * 由 code-style-ts 从 `agent-service.ts` 提取（逻辑与类型分离）。
 */

export interface ContextInfoMeta {
  /** 语义化 token 拆解（recentMessages/memoryTurns/systemPrompt/topicSummaries/total…） */
  tokenBreakdown?: Record<string, number>;
  /** 本次召回的历史轮次 id 列表 */
  turnsRetrieved?: number[];
  /** 本次引用到的话题 id 列表 */
  topicsReferenced?: string[];
  /** #58:上一轮 LLM 调用真实用量（Provider 回传 usage 时才有；首轮为 undefined） */
  measured?: {
    promptTokens: number;
    completionTokens: number;
    cachedTokens?: number;
  };
  /** #58 自适应阈值:估算/实测校准因子 EMA（factor = 真实 prompt / 估算 prompt，samples 为样本数） */
  calibration?: { factor: number; samples: number };
}