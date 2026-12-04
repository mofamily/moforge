/**
 * SessionMeta 类型。
 *
 * 由 code-style-ts 从 `session-manager.ts` 提取（逻辑与类型分离）。
 */

export interface SessionMeta {
  /** 会话唯一 ID */
  id: string;
  /** 会话显示名称 */
  name: string;
  /** 关联的项目（工作区）路径 —— 层1：agent 绑定层（一个目录一个 agent） */
  projectPath: string;
  /**
   * 任务隔离子目录 —— 层2：运行时隔离层（§2.3，两层目录模型 v2.1）。
   *
   * 形如 `<projectPath>/task-YYYYMMDD-HHMMSS-<slug>/`，每个任务（会话）独享；
   * 空串表示旧会话（向前兼容），运行时回退使用 projectPath，行为与历史版本一致。
   * 首次执行时由 guardedRun 懒生成并通过 updateWorkspaceDir 落库。
   */
  workspaceDir: string;
  /**
   * 绑定的目录级 agent ID（§3.1 AgentRegistry 预留字段）。
   * 当前由 AgentRegistry 按 projectPath 归一键管理，可为空。
   */
  agentId?: string;
  /**
   * agent 类型（B 预留）：default=目录级工作 agent；
   * worker/planner 为后续多 agent 协作预留，当前不参与运行逻辑。
   */
  agentType?: "default" | "worker" | "planner";
  /** 该会话使用的模型标识 */
  model: string;
  /** 创建时间（ISO 字符串） */
  createdAt: string;
  /** 最近更新时间（ISO 字符串） */
  updatedAt: string;
  /** 消息条数（仅统计 user 轮） */
  messageCount: number;
}
