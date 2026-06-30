import type { ConversationThread, KeyFact } from '../index';

export class ThreadManager {
  private threads = new Map<string, ConversationThread[]>();
  private keyFacts = new Map<string, KeyFact[]>();
  private turnToThread = new Map<string, Map<number, string>>();

  private ensureSession(sessionId: string): void {
    if (!this.threads.has(sessionId)) {
      this.threads.set(sessionId, []);
      this.keyFacts.set(sessionId, []);
      this.turnToThread.set(sessionId, new Map());
    }
  }

  createThread(sessionId: string, name?: string): ConversationThread {
    this.ensureSession(sessionId);
    const threads = this.threads.get(sessionId)!;
    const thread: ConversationThread = {
      id: crypto.randomUUID(),
      name: name || `新话题 ${threads.length + 1}`,
      summary: '',
      turnIds: [],
      keyFacts: [],
      status: 'active',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    threads.push(thread);
    return thread;
  }

  getThreads(sessionId: string): ConversationThread[] {
    this.ensureSession(sessionId);
    return this.threads.get(sessionId)!;
  }

  getActiveThreads(sessionId: string): ConversationThread[] {
    return this.getThreads(sessionId).filter((t) => t.status === 'active');
  }

  getThread(sessionId: string, threadId: string): ConversationThread | undefined {
    return this.getThreads(sessionId).find((t) => t.id === threadId);
  }

  addTurnToThread(sessionId: string, threadId: string, turnId: number): void {
    this.ensureSession(sessionId);
    const thread = this.getThread(sessionId, threadId);
    if (thread) {
      thread.turnIds.push(turnId);
      thread.updatedAt = Date.now();
      this.turnToThread.get(sessionId)!.set(turnId, threadId);
    }
  }

  getThreadForTurn(sessionId: string, turnId: number): ConversationThread | undefined {
    this.ensureSession(sessionId);
    const threadId = this.turnToThread.get(sessionId)!.get(turnId);
    return threadId ? this.getThread(sessionId, threadId) : undefined;
  }

  updateThreadSummary(sessionId: string, threadId: string, summary: string): void {
    const thread = this.getThread(sessionId, threadId);
    if (thread) {
      thread.summary = summary;
      thread.updatedAt = Date.now();
    }
  }

  addKeyFact(sessionId: string, fact: KeyFact): void {
    this.ensureSession(sessionId);
    this.keyFacts.get(sessionId)!.push(fact);
  }

  getKeyFactsForThread(sessionId: string, threadId: string): KeyFact[] {
    this.ensureSession(sessionId);
    const thread = this.getThread(sessionId, threadId);
    if (!thread) return [];
    return this.keyFacts.get(sessionId)!.filter((f) =>
      thread.turnIds.includes(f.turnId)
    );
  }

  archiveThread(sessionId: string, threadId: string): void {
    const thread = this.getThread(sessionId, threadId);
    if (thread) {
      thread.status = 'archived';
      thread.updatedAt = Date.now();
    }
  }

  shouldSummarize(sessionId: string, threadId: string, threshold: number): boolean {
    const thread = this.getThread(sessionId, threadId);
    return (thread?.turnIds.length ?? 0) >= threshold;
  }
}
