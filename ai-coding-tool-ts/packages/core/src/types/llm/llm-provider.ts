/**
 * Llm provider。
 *
 * 导出符号：LLMProvider。
 */
import type { Message } from "./message";
import type { ChatOptions } from "./chat-options";
import type { LLMRequestMeta } from "./llm-request-meta";
import type { ChatChunk } from "./chat-chunk";

/**
 * LLM Provider 抽象：屏蔽各家 API 差异，统一流式对话 / 请求元数据 / token 计数 / 能力探测。
 */
export interface LLMProvider {
  /** 流式对话 */
  chat(messages: Message[], options: ChatOptions): AsyncIterable<ChatChunk>;

  /**
   * 返回本次请求的元数据（method/url/headers/body），用于轨迹「请求」节点友好展示。
   * 不发起真实网络调用，仅按与 chat() 完全一致的构造逻辑重建请求结构。
   */
  getRequestMeta(messages: Message[], options: ChatOptions): LLMRequestMeta | null;

  /** 计算 token 数 */
  countTokens(messages: Message[], model: string): Promise<number>;

  /** 是否支持 Function Calling */
  supportsFunctionCalling(): boolean;
}
