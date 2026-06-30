import type { ConversationThread, KeyFact } from '../index';
import type { RagService, MemorySearchResult } from '../rag/rag-service';

export class MemoryRetriever {
  private ragService: RagService;
  private maxRetrieve: number;
  private maxInject: number;

  constructor(
    ragService: RagService,
    config?: { maxRetrieve?: number; maxInject?: number }
  ) {
    this.ragService = ragService;
    this.maxRetrieve = config?.maxRetrieve ?? 5;
    this.maxInject = config?.maxInject ?? 3;
  }

  async retrieve(
    sessionId: string,
    query: string,
    currentThread?: ConversationThread,
    recentTurnIds?: number[]
  ): Promise<{
    turns: MemorySearchResult[];
    relevantFacts: KeyFact[];
    threadSummaries: { name: string; summary: string }[];
  }> {
    const results = await this.ragService
      .searchConversation(sessionId, query, this.maxRetrieve)
      .catch(() => [] as MemorySearchResult[]);

    const filtered = results.filter(
      (r) => !recentTurnIds || !recentTurnIds.includes(r.turnId)
    );

    const ranked = this.rankResults(filtered, currentThread);
    const topTurns = ranked.slice(0, this.maxInject);

    const relevantFacts: KeyFact[] = [];
    if (currentThread) {
      const queryLower = query.toLowerCase();
      for (const fact of currentThread.keyFacts) {
        if (queryLower.includes(fact.category.toLowerCase()) ||
            fact.content.toLowerCase().includes(queryLower.split(' ')[0])) {
          relevantFacts.push(fact);
        }
      }
    }

    const threadSummaries = currentThread
      ? [{ name: currentThread.name, summary: currentThread.summary }]
      : [];

    return { turns: topTurns, relevantFacts, threadSummaries };
  }

  private rankResults(
    results: MemorySearchResult[],
    currentThread?: ConversationThread
  ): MemorySearchResult[] {
    const now = Date.now();
    return [...results].sort((a, b) => {
      const scoreA =
        (a.score || 0) * 0.6 +
        (1 / (1 + (now - (a.timestamp || 0)) / 3600000)) * 0.2 +
        0.2;
      const scoreB =
        (b.score || 0) * 0.6 +
        (1 / (1 + (now - (b.timestamp || 0)) / 3600000)) * 0.2 +
        0.2;
      return scoreB - scoreA;
    });
  }
}
