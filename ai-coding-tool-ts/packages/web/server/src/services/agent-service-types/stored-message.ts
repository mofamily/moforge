/**
 * StoredMessage 类型。
 *
 * 由 code-style-ts 从 `agent-service.ts` 提取（逻辑与类型分离）。
 */
import type { AttachmentMeta } from "./attachment-meta";

export interface StoredMessage {
  /** 消息唯一 ID */
  id: string;
  /** 角色：用户 / 助手 / 系统 / 工具 */
  role: "user" | "assistant" | "system" | "tool";
  /** 文本内容 */
  content: string;
  /** 助手消息附带的工具调用（OpenAI 格式） */
  toolCalls?: { id: string; function: { name: string; arguments: string } }[];
  /** 工具执行结果列表，按步骤关联 */
  toolResults?: {
    toolCallId?: string;
    name: string;
    result: { success: boolean; output?: string; error?: string };
    stepId?: string;
    stepTitle?: string;
    stepIndex?: number;
  }[];
  /** 多模态附件引用（用户消息可携带图片/视频） */
  attachments?: AttachmentMeta[];
  /** #205：产出该消息的任务计划 id（计划模式由 server 在 rawPlan.id 确定后事后回填；直连模式恒为空） */
  planId?: string;
  /** 时间戳（毫秒） */
  timestamp: number;
}