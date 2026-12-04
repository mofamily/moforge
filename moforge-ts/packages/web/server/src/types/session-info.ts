/**
 * SessionInfo 类型。
 *
 * 由 code-style-ts 从 `types/index.ts` 拆分（每 interface 一文件）。
 */

export interface SessionInfo {
  /** 会话唯一 ID */
  id: string;
  /** 会话显示名 */
  name: string;
  /** 使用的模型 */
  model: string;
  /** 绑定的项目目录路径（层1：agent 绑定层） */
  projectPath: string;
  /** 任务隔离子目录（层2：运行时隔离），空串=旧会话回退 projectPath */
  workspaceDir?: string;
  /** 绑定的目录级 agent ID（B 预留） */
  agentId?: string;
  /** agent 类型（B 预留，默认 default） */
  agentType?: "default" | "worker" | "planner";
  /** 消息条数 */
  messageCount: number;
  /** 创建时间（ISO 字符串） */
  createdAt: string;
  /** 更新时间（ISO 字符串） */
  updatedAt: string;
}