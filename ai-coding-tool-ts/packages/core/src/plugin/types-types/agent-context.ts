/**
 * AgentContext 类型。
 *
 * 由 code-style-ts 从 `types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */
import type { Message } from "../../types";


export interface AgentContext {
  /** 当前会话 ID */
  sessionId: string;
  /** 工作区根目录 */
  workspacePath: string;
  /** 当前对话消息列表 */
  messages: Message[];
}

