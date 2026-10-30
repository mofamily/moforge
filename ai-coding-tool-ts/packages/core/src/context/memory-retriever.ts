/**
 * Memory retriever。
 *
 * 导出符号：MemoryRetriever。
 */
import type { ConversationThread, KeyFact } from "../types";
import type { RagService } from "../rag/rag-service";
import type { MemorySearchResult } from "../rag/rag-types";

/**
 * 记忆检索器 — 从向量库中召回与当前查询相关的历史对话轮次。
 *
 * 在召回基础上结合「当前话题相关性」与「时间衰减」重排，
 * 并附带当前话题的关键事实与摘要，供上下文编排使用。
 */
export class MemoryRetriever {
  /** 底层 RAG 服务（会话向量检索） */
  private ragService: RagService;
  /** 单次最多检索的候选轮次数 */
  private maxRetrieve: number;
  /** 实际注入上下文的最大轮次数（<= maxRetrieve） */
  private maxInject: number;

  /**
   * @param ragService 底层 RAG 服务
   * @param config.maxRetrieve 最大候选轮次，默认 5
   * @param config.maxInject 最大注入轮次，默认 3
   */
  constructor(ragService: RagService, config?: { maxRetrieve?: number; maxInject?: number }) {
    this.ragService = ragService;
    this.maxRetrieve = config?.maxRetrieve ?? 5;
    this.maxInject = config?.maxInject ?? 3;
  }

  /**
   * 检索当前会话的相关历史记忆。
   *
   * 失败安全：RAG 检索异常时返回空列表，不阻断主流程。
   * 结果会排除近期轮次、按相关性+时间重排，并附带当前话题事实与摘要。
   *
   * @param sessionId 会话 ID
   * @param query 检索文本（通常是当前用户消息）
   * @param currentThread 当前话题线程（用于事实匹配与重排）
   * @param recentTurnIds 需要排除的近期轮次
   * @returns 命中的轮次、相关事实、话题摘要
   */
  async retrieve(
    sessionId: string,
    query: string,
    currentThread?: ConversationThread,
    recentTurnIds?: number[],
  ): Promise<{
    turns: MemorySearchResult[];
    relevantFacts: KeyFact[];
    threadSummaries: { name: string; summary: string }[];
  }> {
    const results = await this.ragService
      .searchConversation(sessionId, query, this.maxRetrieve)
      .catch(() => [] as MemorySearchResult[]);

    const filtered = results.filter((r) => !recentTurnIds || !recentTurnIds.includes(r.turnId));

    const ranked = this.rankResults(filtered, currentThread);
    const topTurns = ranked.slice(0, this.maxInject);

    const relevantFacts: KeyFact[] = [];
    if (currentThread) {
      const queryLower = query.toLowerCase();
      for (const fact of currentThread.keyFacts) {
        if (
          queryLower.includes(fact.category.toLowerCase()) ||
          fact.content.toLowerCase().includes(queryLower.split(" ")[0])
        ) {
          relevantFacts.push(fact);
        }
      }
    }

    const threadSummaries = currentThread
      ? [{ name: currentThread.name, summary: currentThread.summary }]
      : [];

    return { turns: topTurns, relevantFacts, threadSummaries };
  }

  /**
   * 对候选轮次重排：语义相似度为主，叠加时间衰减与基础分。
   *
   * 权重：相似度 0.6 + 时间新鲜度 0.2（越近越高）+ 固定基础分 0.2。
   *
   * @param results 向量检索得到的候选轮次
   * @param currentThread 当前话题线程（预留，未参与当前打分）
   * @returns 按综合得分降序排列的轮次
   */
  private rankResults(
    results: MemorySearchResult[],
    currentThread?: ConversationThread,
  ): MemorySearchResult[] {
    const now = Date.now();
    return [...results].sort((a, b) => {
      // 综合分 = 相似度*0.6 + 时间新鲜度*0.2 + 基础分 0.2
      const scoreA =
        (a.score || 0) * 0.6 + (1 / (1 + (now - (a.timestamp || 0)) / 3600000)) * 0.2 + 0.2;
      const scoreB =
        (b.score || 0) * 0.6 + (1 / (1 + (now - (b.timestamp || 0)) / 3600000)) * 0.2 + 0.2;
      return scoreB - scoreA;
    });
  }
}
