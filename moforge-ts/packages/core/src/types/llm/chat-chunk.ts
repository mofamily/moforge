/**
 * Chat chunk。
 *
 * 导出符号：ChatChunk。
 */
import type { ToolCall } from "./tool-call";

/**
 * 流式对话的一个 chunk（增量片段）。
 */
export interface ChatChunk {
  content: string;
  /** 当前 chunk 中的工具调用片段（跨 chunk 聚合后的完整状态） */
  toolCalls?: ToolCall[];
  finishReason: "stop" | "tool_calls" | "length" | null; // 流式结束原因：正常停止/触发工具调用/上下文截断
  /** 推理过程（部分 Provider 如 o1 / DeepSeek-R1 / Qwen-QwQ 在 content 之前先吐 reasoning，用于 G1 深度思考零成本复用） */
  reasoning_content?: string;
  /** 用量统计（成本透明 §10.7）：Provider 返回的 token 用量，缺失时由 AgentLoop 估算 */
  usage?: {
    /** 输入（提示）token 数 */
    promptTokens?: number;
    /** 输出（补全）token 数 */
    completionTokens?: number;
    /** 缓存命中（prompt cache read）token 数：部分 Provider 在 usage.prompt_tokens_details.cached_tokens 返回 */
    cacheReadTokens?: number;
  };
  /** #287：LLM 响应顶层元数据（OpenAI id/model/created），Provider 不支持时可缺省 */
  responseMeta?: { id?: string; model?: string; created?: number };
}
