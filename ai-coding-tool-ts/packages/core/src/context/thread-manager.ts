/**
 * Thread manager。
 *
 * 导出符号：ThreadManager。
 */
import type { ConversationThread, KeyFact } from "../types";

/**
 * 话题线程管理器 — 维护会话中的「话题」与轮次归属关系。
 *
 * 每个话题（Thread）聚合若干轮次（turnIds）、关键事实（KeyFact）与摘要；
 * 支持创建/归档话题、记录轮次归属、查询某轮所属话题、生成摘要等。
 */
export class ThreadManager {
  /** sessionId → 该会话下的所有话题 */
  private threads = new Map<string, ConversationThread[]>();
  /** sessionId → 该会话下的所有关键事实 */
  private keyFacts = new Map<string, KeyFact[]>();
  /** sessionId → (turnId → threadId) 的索引，便于按轮次反查话题 */
  private turnToThread = new Map<string, Map<number, string>>();

  /** 懒初始化某会话的内部数据结构（幂等） */
  private ensureSession(sessionId: string): void {
    if (!this.threads.has(sessionId)) {
      this.threads.set(sessionId, []);
      this.keyFacts.set(sessionId, []);
      this.turnToThread.set(sessionId, new Map());
    }
  }

  /**
   * 新建一个话题线程。
   *
   * @param sessionId 会话 ID
   * @param name 可选话题名称，缺省时按序号自动命名
   * @returns 新建的话题对象
   */
  createThread(sessionId: string, name?: string): ConversationThread {
    this.ensureSession(sessionId);
    const threads = this.threads.get(sessionId)!;
    const thread: ConversationThread = {
      id: crypto.randomUUID(),
      name: name || `新话题 ${threads.length + 1}`,
      summary: "",
      turnIds: [],
      keyFacts: [],
      status: "active",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    threads.push(thread);
    return thread;
  }

  /** 获取某会话下的全部话题（含已归档） */
  getThreads(sessionId: string): ConversationThread[] {
    this.ensureSession(sessionId);
    return this.threads.get(sessionId)!;
  }

  /** 仅返回状态为 active 的话题 */
  getActiveThreads(sessionId: string): ConversationThread[] {
    return this.getThreads(sessionId).filter((t) => t.status === "active");
  }

  /** 按 ID 精确查找某会话下的话题 */
  getThread(sessionId: string, threadId: string): ConversationThread | undefined {
    return this.getThreads(sessionId).find((t) => t.id === threadId);
  }

  /**
   * 将某轮次归属到指定话题，并更新双向索引与更新时间。
   *
   * @param sessionId 会话 ID
   * @param threadId 话题 ID
   * @param turnId 轮次序号
   */
  addTurnToThread(sessionId: string, threadId: string, turnId: number): void {
    this.ensureSession(sessionId);
    const thread = this.getThread(sessionId, threadId);
    if (thread) {
      thread.turnIds.push(turnId);
      thread.updatedAt = Date.now();
      this.turnToThread.get(sessionId)!.set(turnId, threadId);
    }
  }

  /**
   * 按轮次反查其所属话题。
   *
   * @param sessionId 会话 ID
   * @param turnId 轮次序号
   * @returns 所属话题，或 undefined
   */
  getThreadForTurn(sessionId: string, turnId: number): ConversationThread | undefined {
    this.ensureSession(sessionId);
    const threadId = this.turnToThread.get(sessionId)!.get(turnId);
    return threadId ? this.getThread(sessionId, threadId) : undefined;
  }

  /**
   * 更新话题的摘要文本与时间戳。
   *
   * @param sessionId 会话 ID
   * @param threadId 话题 ID
   * @param summary 新摘要
   */
  updateThreadSummary(sessionId: string, threadId: string, summary: string): void {
    const thread = this.getThread(sessionId, threadId);
    if (thread) {
      thread.summary = summary;
      thread.updatedAt = Date.now();
    }
  }

  /**
   * 追加一条关键事实（如用户偏好、约束）到会话。
   *
   * @param sessionId 会话 ID
   * @param fact 关键事实对象
   */
  addKeyFact(sessionId: string, fact: KeyFact): void {
    this.ensureSession(sessionId);
    this.keyFacts.get(sessionId)!.push(fact);
  }

  /**
   * 获取某话题相关的关键事实（按轮次归属过滤）。
   *
   * @param sessionId 会话 ID
   * @param threadId 话题 ID
   * @returns 该话题下的关键事实列表
   */
  getKeyFactsForThread(sessionId: string, threadId: string): KeyFact[] {
    this.ensureSession(sessionId);
    const thread = this.getThread(sessionId, threadId);
    if (!thread) return [];
    return this.keyFacts.get(sessionId)!.filter((f) => thread.turnIds.includes(f.turnId));
  }

  /**
   * 归档话题（标记为 archived，不再参与活跃话题聚合）。
   *
   * @param sessionId 会话 ID
   * @param threadId 话题 ID
   */
  archiveThread(sessionId: string, threadId: string): void {
    const thread = this.getThread(sessionId, threadId);
    if (thread) {
      thread.status = "archived";
      thread.updatedAt = Date.now();
    }
  }

  /**
   * 判断话题是否达到摘要触发阈值。
   *
   * @param sessionId 会话 ID
   * @param threadId 话题 ID
   * @param threshold 触发摘要所需的最小轮次数
   * @returns 累计轮次 >= threshold 时为 true
   */
  shouldSummarize(sessionId: string, threadId: string, threshold: number): boolean {
    const thread = this.getThread(sessionId, threadId);
    return (thread?.turnIds.length ?? 0) >= threshold;
  }
}
