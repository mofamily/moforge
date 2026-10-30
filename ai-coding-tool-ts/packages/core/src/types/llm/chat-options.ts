/**
 * Chat options。
 *
 * 导出符号：ChatOptions。
 */
import type { ToolDefinition } from "../tool";

/**
 * 一次对话请求的选项。
 */
export interface ChatOptions {
  model: string;
  maxTokens?: number;
  temperature?: number;
  tools?: ToolDefinition[];
  stream?: boolean;
  proxy?: string; // HTTP/HTTPS proxy URL (e.g. http://proxy.company.com:8080)
  signal?: AbortSignal; // §18.6.1 H1: 取消信号,透传到底层 fetch 以中断流式请求
}
