/**
 * ChatMessage 类型。
 *
 * 由 code-style-ts 从 `chat.ts` 提取（逻辑与类型分离）。
 */
import type { ChatAttachment } from "./chat-attachment";

export interface ChatMessage {
  /** 消息唯一标识 */
  id: string;
  /** 消息来源角色 */
  role: "user" | "assistant" | "system" | "tool";
  /** 文本内容（流式输出时会被增量追加） */
  content: string;
  /** 附带图片（多模态输入用），每项为一个 dataUrl（仅当轮内存态，持久化走 attachments） */
  images?: { dataUrl: string }[];
  /** 多模态附件引用（已落盘，可跨会话/刷新恢复） */
  attachments?: ChatAttachment[];
  /** 助手发起的工具调用列表 */
  toolCalls?: { id: string; function: { name: string; arguments: string } }[];
  /** 工具调用结果列表，便于在消息气泡内联展示执行结果 */
  toolResults?: {
    /** 关联的工具调用 id */
    toolCallId?: string;
    /** 工具名称 */
    name: string;
    /** 执行结果：是否成功及输出/错误 */
    result: { success: boolean; output?: string; error?: string };
    /** 所属任务步骤 id（可选） */
    stepId?: string;
    /** 所属任务步骤标题（可选） */
    stepTitle?: string;
    /** 所属任务步骤序号（可选） */
    stepIndex?: number;
  }[];
  /** 真实 LLM 推理流（reasoning_content 逐段累积），用于对话气泡内「思考过程」展示（§H2） */
  thinking?: string[];
  /** 创建时间戳（毫秒） */
  timestamp: number;
  /** 是否处于流式输出中（用于显示打字动画） */
  streaming?: boolean;
}