/**
 * LLM Provider 相关类型（Message / ChatOptions / ChatChunk / LLMProvider）
 */

import type { ToolDefinition } from "./tool";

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

export interface ContentBlock {
  type: "text" | "image_url";
  text?: string;
  image_url?: { url: string };
}

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string; // JSON string
  };
}

export interface ChatOptions {
  model: string;
  maxTokens?: number;
  temperature?: number;
  tools?: ToolDefinition[];
  stream?: boolean;
  proxy?: string; // HTTP/HTTPS proxy URL (e.g. http://proxy.company.com:8080)
  signal?: AbortSignal; // §18.6.1 H1: 取消信号,透传到底层 fetch 以中断流式请求
}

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
}

export interface LLMProvider {
  /** 流式对话 */
  chat(messages: Message[], options: ChatOptions): AsyncIterable<ChatChunk>;

  /** 计算 token 数 */
  countTokens(messages: Message[], model: string): Promise<number>;

  /** 是否支持 Function Calling */
  supportsFunctionCalling(): boolean;
}
