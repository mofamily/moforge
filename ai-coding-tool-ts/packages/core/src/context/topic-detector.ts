import type { EmbeddingProvider } from '../rag/embedding-provider';
import type { ConversationThread, LLMProvider } from '../index';

export class TopicDetector {
  private embeddingProvider: EmbeddingProvider;
  private similarityThreshold: number;
  private newTopicThreshold: number;
  private summaryEmbeddings = new Map<string, number[]>();

  constructor(
    provider: EmbeddingProvider,
    thresholds?: { match?: number; new?: number }
  ) {
    this.embeddingProvider = provider;
    this.similarityThreshold = thresholds?.match ?? 0.7;
    this.newTopicThreshold = thresholds?.new ?? 0.4;
  }

  async detect(
    message: string,
    threads: ConversationThread[]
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
      if (thread.status !== 'active') continue;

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

    if (bestSimilarity >= this.similarityThreshold) {
      return { threadId: bestThreadId, isNewThread: false, confidence: bestSimilarity };
    }

    if (bestSimilarity < this.newTopicThreshold && threads.length > 0) {
      return { isNewThread: true, confidence: 1 - bestSimilarity };
    }

    const mostRecent = threads
      .filter((t) => t.status === 'active')
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];

    return {
      threadId: mostRecent?.id,
      isNewThread: false,
      confidence: bestSimilarity,
    };
  }

  async generateName(
    firstMessage: string,
    provider: LLMProvider
  ): Promise<string> {
    try {
      const prompt = `为以下对话起一个5字以内的简短中文名称，仅输出名称: "${firstMessage.slice(0, 200)}"`;
      const messages = [{ role: 'user' as const, content: prompt }];
      let name = '';
      for await (const chunk of provider.chat(messages, { model: 'deepseek-chat' })) {
        if (chunk.content) name += chunk.content;
      }
      return name.trim().slice(0, 10) || '新话题';
    } catch {
      return '新话题';
    }
  }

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
