import type { Message, LLMProvider, ConversationThread } from "../types";
import { MemoryRetriever } from "./memory-retriever";
import { ThreadManager } from "./thread-manager";

export interface ContextComposerConfig {
  shortTermTurns: number;
  maxContextTokens: number;
  summaryMaxChars: number;
}

/**
 * 上下文编排器 — 将话题摘要、历史记忆、近期对话组装为发给模型的消息序列。
 *
 * 组装顺序：[system] → [topic] → [memory] → [recent] → [current]。
 * 当总 token 接近预算上限（maxContextTokens 的 90%）时，会将历史记忆压缩为单条摘要，
 * 优先保证当前对话不超限。
 */
export class ContextComposer {
  /** 历史记忆检索器（基于向量召回相关对话轮次） */
  private memoryRetriever: MemoryRetriever;
  /** 话题线程管理器（提供当前/相关话题摘要与关键事实） */
  private threadManager: ThreadManager;
  /** LLM Provider，用于 token 计数 */
  private provider: LLMProvider;
  /** 编排配置：短期轮次、最大 token、摘要长度上限 */
  private config: ContextComposerConfig;

  /**
   * @param memoryRetriever 记忆检索器
   * @param threadManager 话题线程管理器
   * @param provider LLM Provider（用于 countTokens）
   * @param config 可选配置，覆盖短期轮次/最大 token/摘要长度
   */
  constructor(
    memoryRetriever: MemoryRetriever,
    threadManager: ThreadManager,
    provider: LLMProvider,
    config?: Partial<ContextComposerConfig>,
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

  /**
   * 编排上下文：组装系统提示、话题摘要、历史记忆、近期对话与当前消息。
   *
   * 返回可直接发送给模型的消息数组，以及包含话题引用、命中轮次、token 分布的元数据。
   * token 超限时自动将历史记忆压缩为一条摘要占位。
   *
   * @param sessionId 会话 ID
   * @param currentMessage 当前用户消息
   * @param recentMessages 近期消息（含可选 system）
   * @param turnId 当前轮次序号
   * @returns 组装后的消息列表与元数据
   */
  async compose(
    sessionId: string,
    currentMessage: string,
    recentMessages: Message[],
    turnId: number,
  ): Promise<{
    messages: Message[];
    metadata: {
      topicsReferenced: string[];
      turnsRetrieved: number[];
      tokenBreakdown: Record<string, number>;
    };
  }> {
    const systemMsg = recentMessages.find((m) => m.role === "system");
    const currentThread = this.threadManager.getThreadForTurn(sessionId, turnId);
    const recentTurnIds =
      recentMessages.filter((m) => m.role === "user" || m.role === "assistant").length > 0
        ? []
        : undefined;

    const topicSection = await this.buildTopicSection(sessionId, currentThread);
    const memory = await this.buildMemorySection(
      sessionId,
      currentMessage,
      currentThread,
      undefined,
    );
    const recentSection = this.buildRecentSection(recentMessages);
    const currentSection: Message = { role: "user", content: currentMessage };

    const assembled: Message[] = [
      ...(systemMsg ? [systemMsg] : []),
      ...(topicSection ? [topicSection] : []),
      ...memory.messages,
      ...recentSection,
      currentSection,
    ];

    let totalTokens = 0;
    const breakdown: Record<string, number> = {
      systemPrompt: 0,
      topicSummaries: 0,
      memoryTurns: 0,
      recentMessages: 0,
      currentMessage: 0,
      total: 0,
      // 记忆条数（本轮注入上下文的历史参考消息数）：与 memoryTurns（token 数）区分口径。
      // 刻意放在 try 之外 —— 原写法在 countTokens 抛错时不会赋值，会回退成 memoryTurns=0（记忆恒 0 复发）。
      memoryItems: memory.messages.length,
    };
    try {
      totalTokens = await this.provider.countTokens(assembled, "");
      breakdown.currentMessage = await this.provider.countTokens([currentSection], "");
      breakdown.recentMessages = await this.provider.countTokens(recentSection, "");
      breakdown.memoryTurns = await this.provider.countTokens(memory.messages, "");
      breakdown.topicSummaries = topicSection
        ? await this.provider.countTokens([topicSection], "")
        : 0;
      breakdown.total = totalTokens;
    } catch {
      /* countTokens fallback */
    }

    // 超过 90% 预算时，将历史记忆压缩为单条摘要，节省 token 给当前上下文
    if (totalTokens > this.config.maxContextTokens * 0.9 && memory.messages.length > 0) {
      assembled.splice(assembled.indexOf(memory.messages[0]), memory.messages.length, {
        role: "user",
        content: `[历史参考，共 ${memory.messages.length} 轮相关对话，因空间限制已摘要]`,
      });
    }

    const turnsRetrieved = memory.turnIds;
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

  /**
   * 构建话题段落：汇总当前话题摘要、已确定关键事实，及相关话题摘要。
   *
   * @param sessionId 会话 ID
   * @param currentThread 当前话题线程；为空或无摘要时返回 null
   * @returns 话题段落消息，或 null
   */
  private async buildTopicSection(
    sessionId: string,
    currentThread?: ConversationThread,
  ): Promise<Message | null> {
    if (!currentThread || !currentThread.summary) return null;

    const activeThreads = this.threadManager
      .getActiveThreads(sessionId)
      .filter((t) => t.id !== currentThread.id)
      .slice(0, 2); // 至多展示 2 个相关话题，控制上下文体积

    const parts: string[] = [];
    parts.push(
      `[当前话题] ${currentThread.name}: ${currentThread.summary.slice(0, this.config.summaryMaxChars)}`,
    );

    const facts = this.threadManager.getKeyFactsForThread(sessionId, currentThread.id);
    if (facts.length > 0) {
      parts.push(`已确定: ${facts.map((f) => f.content).join("; ")}`);
    }

    for (const t of activeThreads) {
      if (t.summary) {
        parts.push(`[相关话题: ${t.name}] ${t.summary.slice(0, this.config.summaryMaxChars)}`);
      }
    }

    return { role: "user", content: parts.join("\n") };
  }

  /**
   * 构建历史记忆段落：向量检索相关对话轮次并映射为「历史参考」消息。
   *
   * @param sessionId 会话 ID
   * @param query 检索文本（通常是当前用户消息）
   * @param currentThread 当前话题线程（用于相关性重排）
   * @param recentTurnIds 需要排除的近期轮次（避免重复注入）
   * @returns 历史参考消息列表
   */
  private async buildMemorySection(
    sessionId: string,
    query: string,
    currentThread?: ConversationThread,
    recentTurnIds?: number[],
  ): Promise<{ messages: Message[]; turnIds: number[] }> {
    const { turns } = await this.memoryRetriever.retrieve(
      sessionId,
      query,
      currentThread,
      recentTurnIds,
    );

    return {
      messages: turns.map((t) => ({
        role: "user" as const,
        content: `[历史参考，轮次 ${t.turnId}] ${t.summary.slice(0, 800)}`,
      })),
      // 把召回的轮次 id 透出，供 context_info 的 turnsRetrieved 统计（P1-4 展示「已引用 X 轮历史」）
      turnIds: turns.map((t) => t.turnId),
    };
  }

  /**
   * 构建近期对话段落：取最近若干轮（不含 system）作为短期上下文。
   *
   * @param recentMessages 近期消息
   * @returns 近期对话消息列表
   */
  private buildRecentSection(recentMessages: Message[]): Message[] {
    if (recentMessages.length === 0) return [];
    const nonSystem = recentMessages.filter((m) => m.role !== "system");
    // 乘以 2：每轮包含 user + assistant 两条消息
    return nonSystem.slice(-this.config.shortTermTurns * 2);
  }
}
