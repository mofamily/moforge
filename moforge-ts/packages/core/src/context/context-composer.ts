/**
 * Context composer。
 *
 * 导出符号：ContextComposerConfig, ContextComposer。
 */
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
  /** 最近一次 compose 的各段引用，供 computeBreakdown 实时重算 token 拆解复用（避免每轮重复检索记忆） */
  private lastSegments: { system?: Message; topic?: Message; memory: Message[] } = { memory: [] };
  /** #58 自适应阈值:估算/实测校准因子（AgentLoop 按 EMA 维护并注入），90% 折叠决策用校准后总量 */
  private calibrationFactor = 1;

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
      // #154 真修复：8192 兜底即空转元凶（与 core DEFAULT 对齐到 32768；正常路径由前端按模型窗口下发）。
      maxContextTokens: config?.maxContextTokens ?? 32768,
      summaryMaxChars: config?.summaryMaxChars ?? 500,
    };
  }

  /**
   * 【#154 真修复】热更新上下文预算：目录级 agent 常驻复用、composer 随之缓存，
   * 用户改预算（或前端按模型窗口重算）后必须能就地生效，而不是永远卡在创建时的旧值。
   */
  setBudget(maxContextTokens: number): void {
    if (!(maxContextTokens > 0)) return;
    this.config.maxContextTokens = maxContextTokens;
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
    // 修复：systemPrompt（系统提示）此前写死为 0 且从未计数，导致「系统/固定」段恒为 0、低估固定上下文。
    try {
      breakdown.systemPrompt = systemMsg ? await this.provider.countTokens([systemMsg], "") : 0;
    } catch {
      /* countTokens fallback */
    }

    // 超过 90% 预算时，将历史记忆压缩为单条摘要，节省 token 给当前上下文。
    // #58 自适应阈值:估算总量乘校准因子（实测/估算比 EMA）后再比较，令折叠决策贴近真实 token 口径。
    if (totalTokens * this.calibrationFactor > this.config.maxContextTokens * 0.9 && memory.messages.length > 0) {
      assembled.splice(assembled.indexOf(memory.messages[0]), memory.messages.length, {
        role: "user",
        content: `[历史参考，共 ${memory.messages.length} 轮相关对话，因空间限制已摘要]`,
      });
    }

    // 缓存本轮各段引用，供 computeBreakdown 每轮实时重算 token 拆解复用（避免重复检索记忆）。
    this.lastSegments = { system: systemMsg, topic: topicSection ?? undefined, memory: memory.messages };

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
   * 实时重算 token 拆解：用于 Agent 主循环每轮 LLM 调用前，基于「当前」activeMessages 重新估算上下文占用，
   * 解决此前只在 compose() 时算一次、后续轮次上下文增长但进度条冻结的问题（Q1 修复）。
   *
   * 设计：system/topic/memory 三段取自上次 compose 缓存（这些段在运行中不被改写，始终位于消息前部），
   * 其 token 数稳定；recentMessages 由 total 减去三段固定量推导，保证 total = 三段之和，
   * 不会出现「分段相加 ≠ 总量」的观感错位。
   *
   * @param activeMessages 当前将发给模型的完整消息序列
   * @returns 与 compose() 同构的 tokenBreakdown（字段同 agent.ts 的 ContextInfoMeta）
   */
  async computeBreakdown(activeMessages: Message[]): Promise<Record<string, number>> {
    const total = await this.safeCount(activeMessages);
    const systemPrompt = this.lastSegments.system
      ? await this.safeCount([this.lastSegments.system])
      : 0;
    const topicSummaries = this.lastSegments.topic
      ? await this.safeCount([this.lastSegments.topic])
      : 0;
    const memoryTurns = this.lastSegments.memory.length
      ? await this.safeCount(this.lastSegments.memory)
      : 0;
    const recentMessages = Math.max(0, total - systemPrompt - topicSummaries - memoryTurns);
    return {
      systemPrompt,
      topicSummaries,
      memoryTurns,
      recentMessages,
      currentMessage: 0,
      total,
      memoryItems: this.lastSegments.memory.length,
    };
  }

  /** token 计数安全包装：countTokens 抛错时回退 0，不影响主流程 */
  private async safeCount(messages: Message[]): Promise<number> {
    try {
      return await this.provider.countTokens(messages, "");
    } catch {
      return 0;
    }
  }

  /**
   * #58 自适应阈值:注入估算/实测校准因子（由 AgentLoop 按真实 usage 的 EMA 维护）。
   * compose 的 90% 折叠判断用「估算总量 × 因子」贴近真实 token 口径；clamp 防异常值。
   */
  setCalibrationFactor(factor: number): void {
    if (Number.isFinite(factor) && factor > 0) {
      this.calibrationFactor = Math.min(5, Math.max(0.2, factor));
    }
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
    const windowSize = this.config.shortTermTurns * 2;
    let window = nonSystem.slice(-windowSize);
    // #159 原子成对：若窗口起点恰为某条 tool 结果消息，其 parent assistant(tool_calls)
    // 必落在被裁掉的更早历史中 → 该 tool 消息成孤儿、发送前被 toOpenAIMessages 兜底丢弃，
    // 丢失工具结果上下文。此处向前补齐整个工具调用轮（producing assistant + 其 tool 结果），
    // 保证窗口边界不切在工具轮中途。
    if (window.length > 0 && window[0].role === "tool") {
      const startIdx = nonSystem.indexOf(window[0]);
      for (let i = startIdx - 1; i >= 0; i--) {
        const m = nonSystem[i];
        window.unshift(m);
        if (m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0) break;
      }
    }
    return window;
  }
}
