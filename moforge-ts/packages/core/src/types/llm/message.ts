/**
 * Message。
 *
 * 导出符号：Message。
 */
import type { ToolCall } from "./tool-call";
import type { ContentBlock } from "./content-block";

/**
 * 对话消息（OpenAI 兼容格式）。
 *
 * role 决定消息来源；content 可为纯文本或富内容块数组；tool 系列字段用于函数调用往返。
 */
export interface Message {
  role: "system" | "user" | "assistant" | "tool";
  content: string | ContentBlock[];
  tool_call_id?: string;
  tool_calls?: ToolCall[];
  name?: string;
  /** 消息唯一 ID（持久化时使用；内存态可空） */
  id?: string;
  /** 消息时间戳（毫秒） */
  timestamp?: number;
  /** 软关联的任务计划 ID（回放时联动该回复由哪个 Plan 产出，可空） */
  planId?: string;
}
