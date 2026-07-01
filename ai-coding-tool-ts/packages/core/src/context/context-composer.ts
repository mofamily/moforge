import type { Message, LLMProvider, ConversationThread } from '../index';
import { MemoryRetriever } from './memory-retriever';
import { ThreadManager } from './thread-manager';

export interface ContextComposerConfig {
  shortTermTurns: number;
  maxContextTokens: number;
  summaryMaxChars: number;
}

export class ContextComposer {
  private memoryRetriever: MemoryRetriever;
  private threadManager: ThreadManager;
  private provider: LLMProvider;
  private config: ContextComposerConfig;

  constructor(
    memoryRetriever: MemoryRetriever,
    threadManager: ThreadManager,
    provider: LLMProvider,
    config?: Partial<ContextComposerConfig>
  ) {
    this.memoryRetriever = memoryRetriever;
    this.threadManager = threadManager;
    this.provider = provider;
    this.config = {
      shortTermTurns: config?.shortTermTurns ?? 10,
      maxContextTokens: config?.maxContextTokens ?? 8192,
      summaryMaxChars: config?.summaryMaxChars ?? 500,
    };
  }

  async compose(
    sessionId: string,
    currentMessage: string,
    recentMessages: Message[],
    turnId: number
  ): Promise<{
    messages: Message[];
    metadata: {
      topicsReferenced: string[];
      turnsRetrieved: number[];
      tokenBreakdown: Record<string, number>;
    };
  }> {
    const systemMsg = recentMessages.find((m) => m.role === 'system');
    const currentThread = this.threadManager.getThreadForTurn(sessionId, turnId);
    const recentTurnIds = recentMessages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .length > 0 ? [] : undefined;

    const topicSection = await this.buildTopicSection(sessionId, currentThread);
    const memorySection = await this.buildMemorySection(
      sessionId, currentMessage, currentThread, undefined
    );
    const recentSection = this.buildRecentSection(recentMessages);
    const currentSection: Message = { role: 'user', content: currentMessage };

    const assembled: Message[] = [
      ...(systemMsg ? [systemMsg] : []),
      ...(topicSection ? [topicSection] : []),
      ...memorySection,
      ...recentSection,
      currentSection,
    ];

    let totalTokens = 0;
    const breakdown: Record<string, number> = { systemPrompt: 0, topicSummaries: 0, memoryTurns: 0, recentMessages: 0, currentMessage: 0, total: 0 };
    try {
      totalTokens = await this.provider.countTokens(assembled, '');
      breakdown.currentMessage = await this.provider.countTokens([currentSection], '');
      breakdown.recentMessages = await this.provider.countTokens(recentSection, '');
      breakdown.memoryTurns = await this.provider.countTokens(memorySection, '');
      breakdown.topicSummaries = topicSection ? await this.provider.countTokens([topicSection], '') : 0;
      breakdown.total = totalTokens;
    } catch { /* countTokens fallback */ }

    if (totalTokens > this.config.maxContextTokens * 0.9 && memorySection.length > 0) {
      assembled.splice(
        assembled.indexOf(memorySection[0]),
        memorySection.length,
        {
          role: 'user',
          content: `[历史参考，共 ${memorySection.length} 轮相关对话，因空间限制已摘要]`,
        }
      );
    }

    const turnsRetrieved: number[] = [];
    const topicsReferenced = currentThread ? [currentThread.id] : [];

    return {
      messages: assembled,
      metadata: {
        topicsReferenced,
        turnsRetrieved,
        tokenBreakdown: breakdown,
      },
    };
  }

  private async buildTopicSection(
    sessionId: string,
    currentThread?: ConversationThread
  ): Promise<Message | null> {
    if (!currentThread || !currentThread.summary) return null;

    const activeThreads = this.threadManager
      .getActiveThreads(sessionId)
      .filter((t) => t.id !== currentThread.id)
      .slice(0, 2);

    const parts: string[] = [];
    parts.push(`[当前话题] ${currentThread.name}: ${currentThread.summary.slice(0, this.config.summaryMaxChars)}`);

    const facts = this.threadManager.getKeyFactsForThread(sessionId, currentThread.id);
    if (facts.length > 0) {
      parts.push(`已确定: ${facts.map((f) => f.content).join('; ')}`);
    }

    for (const t of activeThreads) {
      if (t.summary) {
        parts.push(`[相关话题: ${t.name}] ${t.summary.slice(0, this.config.summaryMaxChars)}`);
      }
    }

    return { role: 'user', content: parts.join('\n') };
  }

  private async buildMemorySection(
    sessionId: string,
    query: string,
    currentThread?: ConversationThread,
    recentTurnIds?: number[]
  ): Promise<Message[]> {
    const { turns } = await this.memoryRetriever.retrieve(
      sessionId, query, currentThread, recentTurnIds
    );

    return turns.map((t) => ({
      role: 'user' as const,
      content: `[历史参考，轮次 ${t.turnId}] ${t.summary.slice(0, 800)}`,
    }));
  }

  private buildRecentSection(recentMessages: Message[]): Message[] {
    if (recentMessages.length === 0) return [];
    const nonSystem = recentMessages.filter((m) => m.role !== 'system');
    return nonSystem.slice(-this.config.shortTermTurns * 2);
  }
}
