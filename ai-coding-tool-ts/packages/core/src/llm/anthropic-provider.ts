/**
 * Anthropic provider。
 *
 * 导出符号：AnthropicProvider。
 */
import type { LLMProvider, ChatChunk, Message, ChatOptions, ToolCall, LLMRequestMeta } from "../types";



/** Anthropic Messages API 端点 */

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";

/** Anthropic API 协议版本号（必须随请求头下发） */

const ANTHROPIC_VERSION = "2023-06-01";



interface AnthropicContent {

  /** 内容类型：文本 / 工具调用 / 工具结果 */

  type: "text" | "tool_use" | "tool_result";

  /** 文本内容（type 为 text 时） */

  text?: string;

  /** 工具调用 ID（type 为 tool_use 时） */

  id?: string;

  /** 工具名称（type 为 tool_use 时） */

  name?: string;

  /** 工具入参（type 为 tool_use 时，JSON 对象） */

  input?: Record<string, unknown>;

  /** 关联的工具调用 ID（type 为 tool_result 时，对应先前 tool_use 的 id） */

  tool_use_id?: string;

  /** 工具结果内容（type 为 tool_result 时，字符串或结构块） */

  content?: string;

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

    const body = this.buildAnthropicBody(messages, options, model);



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

    // content block 下标（event.index）-> 对应 tool_use 的 id，修复「非工具块（如文本）先于 tool_use」

    // 时直接按下标取 accumulatedToolCalls 错位的问题。

    const blockIndexToToolId = new Map<number, string>();

    // #58:累积真实用量——message_start 带 input_tokens（含缓存命中），message_delta 带 output_tokens

    let lastUsage:

      | { promptTokens?: number; completionTokens?: number; cacheReadTokens?: number }

      | undefined;

    // #58:message_stop 是否已产出终结 chunk（防止循环后兜底重复 yield 正文）

    let finished = false;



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

          // #58:真实用量解析（message_start: input_tokens + 缓存命中；message_delta: output_tokens）

          if (event.type === "message_start") {

            const u = event.message?.usage as

              | { input_tokens?: number; cache_read_input_tokens?: number }

              | undefined;

            if (u) {

              lastUsage = {

                promptTokens: u.input_tokens,

                cacheReadTokens: u.cache_read_input_tokens,

              };

            }

          } else if (event.type === "message_delta") {

            const u = event.usage as { output_tokens?: number } | undefined;

            if (u?.output_tokens) {

              lastUsage = { ...lastUsage, completionTokens: u.output_tokens };

            }

          } else if (event.type === "content_block_start") {

            if (event.content_block?.type === "tool_use") {

              const id = event.content_block.id;

              const name = event.content_block.name;

              blockIndexToToolId.set(event.index, id);

              accumulatedToolCalls.set(id, { name, input: "" });

            }

          } else if (event.type === "content_block_delta") {

            const delta = event.delta;

            if (delta?.type === "text_delta") {

              fullText += delta.text || "";

              yield { content: delta.text || "", finishReason: null };

            } else if (delta?.type === "input_json_delta") {

              // 通过 content block 下标映射到正确的 tool_use id（而非按累积顺序猜测）

              const id = blockIndexToToolId.get(event.index);

              if (id) {

                const tc = accumulatedToolCalls.get(id);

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

            // #58:终结 chunk 直接附带真实用量（retryChat 在 finish_reason 处消费，双保险防 usage 丢失）

            finished = true;

            if (toolCalls.length > 0) {

              yield { content: "", toolCalls, finishReason: "tool_calls", usage: lastUsage };

            } else {

              yield { content: "", finishReason: "stop", usage: lastUsage };

            }

          }

        } catch {

          /* skip malformed SSE lines */

        }

      }

    }



    if (fullText && !finished) {

      yield { content: fullText, finishReason: "stop" };

    }

    // #58:流末兜底回传 usage（message_stop 未出现等异常收尾场景；与终结 chunk 重复时同值覆盖，无害）

    if (lastUsage && !finished) {

      yield { content: "", finishReason: null, usage: lastUsage };

    }

  }



  /**

   * 构造与 chat() 完全一致的 Anthropic 请求体，供真实调用与轨迹「请求」节点共用同一份逻辑。

   */

  private buildAnthropicBody(

    messages: Message[],

    options: ChatOptions,

    model: string,

  ): Record<string, unknown> {

    // 从 messages 提取 system prompt（Anthropic 使用单独的 system 字段）

    let systemPrompt: string | undefined;

    const anthropicMessages: AnthropicMessage[] = [];

    // 连续 role:"tool" 的结果累积为单个 user 消息内的 tool_result 块（须在下一个非 tool 消息前 flush）

    let pendingToolResults: AnthropicContent[] = [];



/**
 * 冲刷累积的工具结果：将本轮 tool_result 内容一次性回写给流消费方。
 * 用于 Anthropic 流式协议下聚合并输出分散的 tool_use / tool_result。
 */
    const flushToolResults = () => {

      if (pendingToolResults.length > 0) {

        anthropicMessages.push({ role: "user", content: pendingToolResults.slice() });

        pendingToolResults = [];

      }

    };



    for (let i = 0; i < messages.length; i++) {

      const m = messages[i];

      if (m.role === "system") {

        systemPrompt = (systemPrompt || "") + (typeof m.content === "string" ? m.content : "") + "\n";

        continue;

      }

      if (m.role === "assistant") {

        // assistant 消息：文本块 + tool_use 块（按 OpenAI tool_calls 顺序还原）

        flushToolResults();

        const blocks: AnthropicContent[] = [];

        const text = typeof m.content === "string" ? m.content : "";

        if (text) blocks.push({ type: "text", text });

        if (m.tool_calls && m.tool_calls.length > 0) {

          for (const tc of m.tool_calls) {

            let input: Record<string, unknown> = {};

            try {

              input = JSON.parse(tc.function.arguments || "{}");

            } catch {

              input = {};

            }

            blocks.push({ type: "tool_use", id: tc.id, name: tc.function.name, input });

          }

        }

        anthropicMessages.push({

          role: "assistant",

          content: blocks.length > 0 ? blocks : "",

        });

      } else if (m.role === "tool") {

        // role:"tool" 结果：转为 user 消息中的 tool_result 块（用 tool_call_id 关联 tool_use）

        const tcId = m.tool_call_id || "";

        const text = typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "");

        pendingToolResults.push({ type: "tool_result", tool_use_id: tcId, content: text });

      } else {

        // user 文本消息

        flushToolResults();

        const text = typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "");

        const prev =

          anthropicMessages.length > 0 ? anthropicMessages[anthropicMessages.length - 1] : null;

        if (prev && prev.role === "user" && typeof prev.content === "string") {

          prev.content = prev.content + "\n" + text;

        } else {

          anthropicMessages.push({ role: "user", content: text });

        }

      }

    }

    flushToolResults();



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

    return body;

  }



  /**

   * 轨迹「请求」节点：重建本次请求元数据（method/url/headers/body），不发真实网络调用（Q6b 修复）。

   * body 内 messages/tools 可能含文件内容，交由上层 buildTrace 统一脱敏后再落库。

   */

  getRequestMeta(messages: Message[], options: ChatOptions): LLMRequestMeta | null {

    const model = options.model || this.model;

    const body = this.buildAnthropicBody(messages, options, model);

    return {

      method: "POST",

      url: ANTHROPIC_API_URL,

      headers: {

        "Content-Type": "application/json",

        "x-api-key": "***",

        "anthropic-version": ANTHROPIC_VERSION,

        "anthropic-dangerous-direct-browser-access": "true",

      },

      bodyPreview: JSON.stringify(body),

    };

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

