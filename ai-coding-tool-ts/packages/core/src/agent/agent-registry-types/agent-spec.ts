/**
 * AgentSpec 类型。
 *
 * 由 code-style-ts 从 `agent-registry.ts` 提取（逻辑与类型分离）。
 */
import type { AgentLoop } from "../agent-loop";

export interface AgentSpec {
  /**
   * 缓存键：通常 = `makeConfigKey(config) | workspacePath`（§2.4 必须含 workspaceDir）。
   * 同目录不同任务子目录 → 不同 cacheKey → 各自独立实例（满足任务隔离）；
   * 同目录同任务子目录 → 跨会话复用同一实例（满足「一个目录一个 agent、持续学习」）。
   */
  cacheKey: string;
  /**
   * 真正构造 AgentLoop 的工厂。**仅在缓存未命中或 cacheKey 变更时调用一次**。
   * 业务代码统一通过 `acquire` 触发，不直接 new。
   */
  factory: () => AgentLoop;
}
