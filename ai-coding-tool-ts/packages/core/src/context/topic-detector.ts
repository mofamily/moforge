/**
 * Topic detector。
 *
 * 导出符号：TopicDetector。
 */
import type { EmbeddingProvider } from "../rag/embedding-provider";
import type { ConversationThread, LLMProvider } from "../types";
import { buildTopicNamePrompt } from "../prompts/topic-prompt";

/**
 * 话题检测器 — 判断新消息应归入既有话题还是开新话题。
 *
 * 将消息与各活跃话题摘要做余弦相似度比较：
 * 相似度 >= match 阈值（默认 0.7）归入最相似话题；
 * 相似度 < new 阈值（默认 0.4）判定为新话题；
 * 介于两者之间时回退到最近活跃话题。
 */
export class TopicDetector {
  /** 文本向量化提供者 */
  private embeddingProvider: EmbeddingProvider;
  /** 归入既有话题所需的相似度下限（默认 0.7） */
  private similarityThreshold: number;
  /** 判定为新话题的相似度上限（默认 0.4） */
  private newTopicThreshold: number;
  /** 话题摘要向量缓存：threadId → 向量，避免重复 embedding */
  private summaryEmbeddings = new Map<string, number[]>();

  /**
   * @param provider 文本向量化提供者
   * @param thresholds.match 归入阈值，默认 0.7
   * @param thresholds.new 新话题阈值，默认 0.4
   */
  constructor(provider: EmbeddingProvider, thresholds?: { match?: number; new?: number }) {
    this.embeddingProvider = provider;
    this.similarityThreshold = thresholds?.match ?? 0.7;
    this.newTopicThreshold = thresholds?.new ?? 0.4;
  }

  /**
   * 检测消息应归属的话题。
   *
   * 决策三分支：相似度 >= match 归入最相似话题；
   * < new 判定为新话题；中间值回退到最近活跃话题。
   *
   * @param message 当前用户消息
   * @param threads 候选话题列表（通常取活跃话题）
   * @returns 命中话题 ID、是否新话题、置信度
   */
  async detect(
    message: string,
    threads: ConversationThread[],
  ): Promise<{
    threadId?: string;
    isNewThread: boolean;
    confidence: number;
  }> {
    if (threads.length === 0) {
      return { isNewThread: true, confidence: 1 };
    }

    const [msgVec] = await this.embeddingProvider.embed([message]);

    let bestThreadId: string | undefined;
    let bestSimilarity = 0;

    for (const thread of threads) {
      if (thread.status !== "active") continue;

      let summaryVec = this.summaryEmbeddings.get(thread.id);
      if (!summaryVec && thread.summary) {
        const [vec] = await this.embeddingProvider.embed([thread.summary]);
        summaryVec = vec;
        this.summaryEmbeddings.set(thread.id, summaryVec);
      }
      if (!summaryVec) continue;

      const sim = this.cosineSimilarity(msgVec, summaryVec);
      if (sim > bestSimilarity) {
        bestSimilarity = sim;
        bestThreadId = thread.id;
      }
    }

    // 高相似度：归入最相似话题
    if (bestSimilarity >= this.similarityThreshold) {
      return { threadId: bestThreadId, isNewThread: false, confidence: bestSimilarity };
    }

    // 低相似度：判定为新话题
    if (bestSimilarity < this.newTopicThreshold && threads.length > 0) {
      return { isNewThread: true, confidence: 1 - bestSimilarity };
    }

    const mostRecent = threads
      .filter((t) => t.status === "active")
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];

    return {
      threadId: mostRecent?.id,
      isNewThread: false,
      confidence: bestSimilarity,
    };
  }

  /**
   * 为新话题生成简短中文名称（限 10 字以内）。
   *
   * 失败安全：LLM 调用异常时回退为「新话题」。
   *
   * @param firstMessage 话题首条消息（用于提炼名称）
   * @param provider LLM Provider
   * @returns 话题名称
   */
  async generateName(firstMessage: string, provider: LLMProvider): Promise<string> {
    try {
      const prompt = buildTopicNamePrompt(firstMessage);
      const messages = [{ role: "user" as const, content: prompt }];
      let name = "";
      for await (const chunk of provider.chat(messages, { model: "deepseek-chat" })) {
        if (chunk.content) name += chunk.content;
      }
      return name.trim().slice(0, 10) || "新话题";
    } catch {
      return "新话题";
    }
  }

  /**
   * 计算两向量的余弦相似度，范围 [-1, 1]。
   *
   * @param a 向量 A
   * @param b 向量 B
   * @returns 余弦相似度；任一向量为零向量时返回 0
   */
  private cosineSimilarity(a: number[], b: number[]): number {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      dot += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }
    if (normA === 0 || normB === 0) return 0;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  }
}
