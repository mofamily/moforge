/**
 * AgentRegistry 类型。
 *
 * 由 code-style-ts 从 `agent-registry.ts` 提取（逻辑与类型分离）。
 */
import type { AgentLoop } from "../agent-loop";
import type { AgentSpec } from "./agent-spec";

export interface AgentRegistry {
  /** 按目录获取（或创建）AgentLoop。相同 projectPath + cacheKey 复用同一实例（一个目录一个 agent）。 */
  acquire(projectPath: string, spec: AgentSpec): AgentLoop;
  /** 仅查询不创建：返回该目录当前缓存的 AgentLoop（无则 undefined）。projectPath 可空（尚未绑定目录的会话返回 undefined）。 */
  get(projectPath?: string): AgentLoop | undefined;
  /** 释放某目录的全部 AgentLoop 实例（如目录被删除 / agent 需重建时调用）。 */
  release(projectPath?: string): void;
  /** 列出所有缓存的 AgentLoop（调试/可观测用）。 */
  list(): AgentLoop[];
}
