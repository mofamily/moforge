import type { ConversationTurn, RagService } from '../rag/rag-service';
import { ThreadManager } from './thread-manager';
import type { LLMProvider } from '../index';

export class PostProcessor {
  private ragService: RagService;
  private threadManager: ThreadManager;

  constructor(ragService: RagService, threadManager: ThreadManager) {
    this.ragService = ragService;
    this.threadManager = threadManager;
  }

  async process(
    sessionId: string,
    turnId: number,
    threadId: string,
    userMessage: string,
    assistantMessage: string,
    options?: { skipIndexing?: boolean; provider?: LLMProvider }
  ): Promise<{
    indexingQueued: boolean;
    shouldSummarize: boolean;
    summary?: string;
  }> {
    this.threadManager.addTurnToThread(sessionId, threadId, turnId);

    if (!options?.skipIndexing) {
      const turns: ConversationTurn[] = [
        {
          turnId,
          role: 'user',
          content: userMessage,
          timestamp: Date.now() - 1,
        },
        {
          turnId,
          role: 'assistant',
          content: assistantMessage.slice(0, 2000),
          timestamp: Date.now(),
        },
      ];
      this.ragService.indexConversation(sessionId, turns).catch(() => {});
    }

    const shouldSummarize = this.threadManager.shouldSummarize(sessionId, threadId, 6);
    let summary: string | undefined;

    if (shouldSummarize && options?.provider) {
      const thread = this.threadManager.getThread(sessionId, threadId);
      if (thread) {
        const factContent = this.threadManager
          .getKeyFactsForThread(sessionId, threadId)
          .map((f) => f.content)
          .join('; ');

        const prompt = `为以下对话话题生成200字中文摘要:\n话题: ${thread.name}\n用户最新消息: ${userMessage.slice(0, 500)}\n助手回复: ${assistantMessage.slice(0, 500)}\n已有关键事实: ${factContent || '无'}\n\n仅输出摘要内容，不要其他:`;

        try {
          const messages = [{ role: 'user' as const, content: prompt }];
          let result = '';
          for await (const chunk of options.provider.chat(messages, { model: '' })) {
            if (chunk.content) result += chunk.content;
          }
          summary = result.trim().slice(0, 500);
          this.threadManager.updateThreadSummary(sessionId, threadId, summary);
        } catch { /* summary generation failed */ }
      }
    }

    return { indexingQueued: true, shouldSummarize, summary };
  }
}
