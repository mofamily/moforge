import type { LLMProvider, ChatChunk, Message, ChatOptions, ToolCall } from "../types";

/** Anthropic Messages API 端点 */
const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
/** Anthropic API 协议版本号（必须随请求头下发） */
const ANTHROPIC_VERSION = "2023-06-01";

interface AnthropicContent {
  /** 内容类型：文本或工具调用 */
  type: "text" | "tool_use";
  /** 文本内容（type 为 text 时） */
  text?: string;
  /** 工具调用 ID（type 为 tool_use 时） */
  id?: string;
  /** 工具名称（type 为 tool_use 时） */
  name?: string;
  /** 工具入参（type 为 tool_use 时，JSON 对象） */
  input?: Record<string, unknown>;
}

interface AnthropicMessage {
  /** 角色：Anthropic 仅区分 user / assistant */
  role: string;
  /** 文本内容或结构化的内容块数组 */
  content: string | AnthropicContent[];
}

/**
 * Anthropic（Claude）LLM Provider。
 *
 * 负责把内部统一消息格式转换为 Anthropic Messages API 格式，
 * 通过 SSE 流式解析 content_block，聚合并回传文本/工具调用。
 */
export class AnthropicProvider implements LLMProvider {
  /** Anthropic API Key（随 x-api-key 头下发） */
  private apiKey: string;
  /** 默认模型标识（未显式指定时使用） */
  private model: string;

  /**
   * @param apiKey Anthropic API Key
   * @param model 模型标识，默认 claude-sonnet-4-20250514
   */
  constructor(apiKey: string, model: string = "claude-sonnet-4-20250514") {
    this.apiKey = apiKey;
    this.model = model;
  }

  /**
   * 流式对话。
   *
   * 把内部消息转为 Anthropic 格式（system 单独抽取、相邻同角色合并），
   * 调用 SSE 流式接口，逐块 yield 文本；工具调用按 content_block 累积，
   * 在 message_stop 时归一为 tool_calls 一次回传。
   *
   * @param messages 对话历史消息
   * @param options 对话选项（model / maxTokens / tools / temperature / proxy）
   * @yields ChatChunk（流式文本片段或工具调用结果）
   */
  async *chat(messages: Message[], options: ChatOptions): AsyncGenerator<ChatChunk> {
    const model = options.model || this.model;

    // 从 messages 提取 system prompt（Anthropic 使用单独的 system 字段）
    let systemPrompt: string | undefined;
    const anthropicMessages: AnthropicMessage[] = [];

    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m.role === "system") {
        systemPrompt = (systemPrompt || "") + m.content + "\n";
        continue;
      }
      // 将内部角色转为 Anthropic 格式：system 已抽离，tool 结果归并为 user
      const role = m.role === "assistant" ? "assistant" : "user";
      const content = typeof m.content === "string" ? m.content : "";
      const prev =
        anthropicMessages.length > 0 ? anthropicMessages[anthropicMessages.length - 1] : null;
      if (prev && prev.role === role) {
        const prevContent = typeof prev.content === "string" ? prev.content : "";
        prev.content = prevContent + "\n" + content;
      } else {
        anthropicMessages.push({ role, content });
      }
    }

    // 将工具定义转为 Anthropic 格式
    const anthropicTools =
      options.tools?.map((t) => ({
        name: t.function.name,
        description: t.function.description,
        input_schema: t.function.parameters,
      })) || undefined;

    const body: Record<string, unknown> = {
      model,
      max_tokens: options.maxTokens || 4096,
      messages: anthropicMessages,
      stream: true,
    };
    if (systemPrompt) body.system = systemPrompt.trim();
    if (anthropicTools && anthropicTools.length > 0) body.tools = anthropicTools;
    if (options.temperature !== undefined) body.temperature = options.temperature;

    // 代理支持
    const proxyUrl = this.resolveProxy(options.proxy);
    const fetchOptions: RequestInit & { dispatcher?: unknown } = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify(body),
    };
    if (proxyUrl) {
      try {
        const { HttpsProxyAgent } = require("https-proxy-agent");
        (fetchOptions as any).dispatcher = new HttpsProxyAgent(proxyUrl);
      } catch {
        /* proxy not available */
      }
    }

    const response = await fetch(ANTHROPIC_API_URL, fetchOptions);
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Anthropic API error ${response.status}: ${errText.substring(0, 200)}`);
    }

    if (!response.body) throw new Error("No response body");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";
    const accumulatedToolCalls: Map<string, { name: string; input: string }> = new Map();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6);
        if (data === "[DONE]") continue;

        try {
          const event = JSON.parse(data);
          if (event.type === "content_block_start") {
            if (event.content_block?.type === "tool_use") {
              const id = event.content_block.id;
              const name = event.content_block.name;
              accumulatedToolCalls.set(id, { name, input: "" });
            }
          } else if (event.type === "content_block_delta") {
            const delta = event.delta;
            if (delta?.type === "text_delta") {
              fullText += delta.text || "";
              yield { content: delta.text || "", finishReason: null };
            } else if (delta?.type === "input_json_delta") {
              const index = event.index;
              // Find the tool call by index
              const keys = Array.from(accumulatedToolCalls.keys());
              if (index < keys.length) {
                const tc = accumulatedToolCalls.get(keys[index]);
                if (tc) tc.input += delta.partial_json || "";
              }
            }
          } else if (event.type === "content_block_stop") {
            // Tool use block completed
          } else if (event.type === "message_stop") {
            // Build tool calls from accumulated data
            const toolCalls: ToolCall[] = [];
            for (const [id, tc] of accumulatedToolCalls) {
              try {
                const args = JSON.parse(tc.input);
                toolCalls.push({
                  id,
                  type: "function",
                  function: { name: tc.name, arguments: JSON.stringify(args) },
                });
              } catch {
                /* incomplete JSON */
              }
            }
            if (toolCalls.length > 0) {
              yield { content: fullText, toolCalls, finishReason: "tool_calls" };
            } else {
              yield { content: fullText, finishReason: "stop" };
            }
          }
        } catch {
          /* skip malformed SSE lines */
        }
      }
    }

    if (fullText) {
      yield { content: fullText, finishReason: "stop" };
    }
  }

  /**
   * 估算消息 token 数（粗略：按字符数 / 3.5）。
   *
   * 与 OpenAI 实现保持一致，用于上下文裁剪阈值判断；精确计数需接入 tokenizer。
   */
  async countTokens(messages: Message[], _model?: string): Promise<number> {
    return messages.reduce((sum, m) => sum + Math.ceil((m.content?.length || 0) / 3.5), 0);
  }

  /** 解析代理地址：显式参数 > 环境变量 HTTPS_PROXY/HTTP_PROXY */
  private resolveProxy(proxy?: string): string | undefined {
    return proxy || process.env.HTTPS_PROXY || process.env.HTTP_PROXY || undefined;
  }

  /** Claude 原生支持 tool use，等价于 Function Calling */
  supportsFunctionCalling(): boolean {
    return true; // Claude 支持 tool use (Function Calling 等效)
  }
}
