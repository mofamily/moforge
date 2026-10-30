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

/** 创建 AgentLoop 的规格：含用于区分实例的缓存键（含 workspaceDir）与构建工厂。 */

/** Agent 注册表抽象：按目录维度管理 AgentLoop 实例的生命周期。 */

/**
 * 单进程内按目录索引的 AgentLoop 注册表实现。
 *
 * 内部以「归一化目录路径」为唯一键，存 { agent, cacheKey }。
 * - 同键 + 同 cacheKey → 直接复用（跨任务/跨会话持续学习）；
 * - 同键 + 异 cacheKey（如切换任务子目录）→ 重建（重新 factory）；
 * - `release(projectPath)` 删除该目录所有缓存实例。
 */
export class SingleAgentRegistry implements AgentRegistry {
  /** 归一化目录路径 → { agent, cacheKey } */
  private agents = new Map<string, { agent: AgentLoop; cacheKey: string }>();

  acquire(projectPath: string, spec: AgentSpec): AgentLoop {
    const key = normalizeProjectPath(projectPath);
    const entry = this.agents.get(key);
    // 缓存命中且配置（含任务子目录）未变 → 复用同一 agent
    if (entry && entry.cacheKey === spec.cacheKey) {
      return entry.agent;
    }
    // 配置变更（如切换任务子目录 workspaceDir）/ 首次创建 → 重建该目录 agent（§2.4）
    const agent = spec.factory();
    this.agents.set(key, { agent, cacheKey: spec.cacheKey });
    return agent;
  }

  get(projectPath?: string): AgentLoop | undefined {
    return this.agents.get(normalizeProjectPath(projectPath || ""))?.agent;
  }

  release(projectPath?: string): void {
    const key = normalizeProjectPath(projectPath || "");
    if (key) this.agents.delete(key);
  }

  list(): AgentLoop[] {
    return Array.from(this.agents.values()).map((e) => e.agent);
  }
}

