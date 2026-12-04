/**
 * Agent 注册表（§3.1 v2.1 冻结版）
 *
 * 把原 `agent-service` 里散落的 `sessionAgents: Map<sessionId, AgentLoop>` 重构为
 * 「按 **目录（projectPath）** 索引」的注册表。语义纠偏：**一个目录 = 一个 agent**，
 * 该 agent 跨该目录下的所有任务（会话）复用、持续学习用户偏好（§2.2 层1）。
 *
 * 硬性约束（§3.1）：所有 `new AgentLoop(...)` 必须经由 `AgentRegistry.acquire(projectPath, ...)`，
 * **禁止业务代码散落直接 `new AgentLoop`**。
 *
 * 缓存键说明（§2.4）：`AgentSpec.cacheKey` 通常 = `makeConfigKey(config) | workspacePath`，
 * 必须含 `workspaceDir`（任务子目录），否则切换任务子目录仍会复用旧实例、把文件落错目录。
 * 当 cacheKey 变更（如切换任务子目录）时，`acquire` 自动重建该目录 agent。
 *
 * 与「总 agent = 画像聚合器（§3.3）」的关系：本注册表只负责**目录级 agent 的获取/缓存/释放**，
 * 不调度任务；目录 agent 每次任务结束后把画像增量同步给总 agent（复用 `MainAgent` 单例），
 * 详见 `directory-profile.ts` 的同步契约注释。
 */
import type { AgentSpec, AgentRegistry } from "./agent-registry-types";
export type { AgentSpec, AgentRegistry } from "./agent-registry-types";

import type { AgentLoop } from "./agent-loop";
import { normalizeProjectPath } from "../session/session-manager";
import { brandEnv } from "../config/env";

/** 创建 AgentLoop 的规格：含用于区分实例的缓存键（含 workspaceDir）与构建工厂。 */

/** Agent 注册表抽象：按目录维度管理 AgentLoop 实例的生命周期。 */

/**
 * 单进程内按 key 索引的 AgentLoop 注册表实现。
 *
 * #192 起 key 语义从「目录」改为「会话」：一个会话一个 agent 实例。
 * 同目录多会话不再共享实例 —— 共享实例在并发时会被 setSessionId 互相清空上下文（串会话），
 * 加目录锁又会让第二个会话排队。目录级的「持续学习」改由项目画像承担，不再靠共用实例。
 *
 * - 同键 + 同 cacheKey → 直接复用；
 * - 同键 + 异 cacheKey（切换模型/执行模式）→ 重建；
 * - 超过 maxSize → 淘汰最久未使用且不在运行的实例（运行中的不回收）。
 */
export class SingleAgentRegistry implements AgentRegistry {
  /** 归一化 key → { agent, cacheKey } */
  private agents = new Map<string, { agent: AgentLoop; cacheKey: string }>();
  /** key → 最近一次使用时间（LRU 淘汰依据） */
  private lastUsed = new Map<string, number>();
  /** 常驻实例上限，可由 MOFORGE_AGENT_CACHE_SIZE（旧 AI_TOOL_AGENT_CACHE_SIZE 兼容）覆盖（默认 12） */
  private readonly maxSize: number;

  constructor(maxSize?: number) {
    const fromEnv = Number(brandEnv("AGENT_CACHE_SIZE"));
    const n = maxSize ?? (Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 12);
    this.maxSize = Math.max(1, Math.floor(n));
  }

  acquire(key: string, spec: AgentSpec): AgentLoop {
    const k = normalizeProjectPath(key);
    const entry = this.agents.get(k);
    // 缓存命中且配置未变 → 复用同一 agent
    if (entry && entry.cacheKey === spec.cacheKey) {
      this.lastUsed.set(k, Date.now());
      return entry.agent;
    }
    this.evictIfNeeded();
    // 配置变更 / 首次创建 → 重建
    const agent = spec.factory();
    this.agents.set(k, { agent, cacheKey: spec.cacheKey });
    this.lastUsed.set(k, Date.now());
    return agent;
  }

  /** 淘汰最久未使用且当前不在运行的实例；全在运行则允许暂时超限 */
  private evictIfNeeded(): void {
    if (this.agents.size < this.maxSize) return;
    const candidates = Array.from(this.agents.keys())
      .filter((k) => !this.agents.get(k)!.agent.isRunning?.())
      .sort((a, b) => (this.lastUsed.get(a) ?? 0) - (this.lastUsed.get(b) ?? 0));
    while (this.agents.size >= this.maxSize && candidates.length > 0) {
      const victim = candidates.shift()!;
      this.agents.delete(victim);
      this.lastUsed.delete(victim);
    }
  }

  get(key?: string): AgentLoop | undefined {
    return this.agents.get(normalizeProjectPath(key || ""))?.agent;
  }

  release(key?: string): void {
    const k = normalizeProjectPath(key || "");
    if (k) {
      this.agents.delete(k);
      this.lastUsed.delete(k);
    }
  }

  list(): AgentLoop[] {
    return Array.from(this.agents.values()).map((e) => e.agent);
  }
}
