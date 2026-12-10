/**
 * OpenAI 兼容协议 LLM Provider 实现
 *
 * 本模块负责与 OpenAI 兼容协议的大语言模型 API 通信。
 * 所有国内主流模型（通义千问、DeepSeek、智谱GLM、Kimi 等）
 * 都遵循 OpenAI 的 Chat Completions API 格式，因此一个实现即可覆盖所有。
 *
 * 关键概念：
 * - baseURL: API 端点地址，不同服务商有不同的 URL
 * - Streaming (流式响应): 服务端通过 SSE 逐字推送，用户可实时看到 LLM 的输出
 * - Function Calling: LLM 返回结构化的工具调用指令（Phase 2 实现）
 * - Token: LLM 处理文本的最小单元，中文约 1-2 个 token/字
 *
 * 参考：
 * - OpenAI API 文档: https://platform.openai.com/docs/api-reference/chat
 * - 通义千问 API: https://help.aliyun.com/zh/dashscope/developer-reference/api-details
 * - DeepSeek API: https://platform.deepseek.com/api-docs
 */

import { sanitizeToolConversation } from "./tool-message-sanitizer";
import OpenAI from "openai";
import type {
  LLMProvider,
  Message,
  ChatOptions,
  ChatChunk,
  ToolDefinition,
  ToolCall,
  LLMRequestMeta,
} from "../types";

/**
 * 国内主流 LLM 服务商的预设配置
 *
 * 每个服务商只是 baseURL 不同，API 格式完全兼容 OpenAI。
 * 用户只需提供 API Key 和选择服务商即可切换模型。
 */
export const LLM_PROVIDERS = {
  qwen: {
    name: "通义千问 (Qwen)",
    baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-plus",
  },
  deepseek: {
    name: "DeepSeek",
    baseURL: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
  },
  zhipu: {
    name: "智谱 GLM",
    baseURL: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-4-flash",
  },
  moonshot: {
    name: "Moonshot (Kimi)",
    baseURL: "https://api.moonshot.cn/v1",
    defaultModel: "moonshot-v1-8k",
  },
  openai: {
    name: "OpenAI",
    baseURL: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
  },
  ollama: {
    name: "Ollama (本地)",
    baseURL: getOllamaBaseURL(),
    defaultModel: "qwen2.5:7b",
  },
} as const;

export type LLMProviderName = keyof typeof LLM_PROVIDERS | "anthropic";

/**
 * 解析 Ollama 服务地址。
 *
 * 读取 OLLAMA_HOST 环境变量，自动补全协议前缀与 /v1 后缀，
 * 使其兼容 OpenAI 客户端（如 "localhost:11434" → "http://localhost:11434/v1"）。
 */
function getOllamaBaseURL(): string {
  const host = process.env.OLLAMA_HOST || "localhost:11434";
  // 如果用户配置了 OLLAMA_HOST 但没有协议前缀，自动补充
  const url = host.startsWith("http") ? host : `http://${host}`;
  return url.endsWith("/v1") ? url : `${url}/v1`;
}

/**
 * OpenAI 兼容协议 Provider
 *
 * 核心实现：统一处理国内所有兼容 OpenAI 协议的 LLM。
 *
 * 关键设计：
 * 1. 使用 openai 官方 npm 包的 OpenAI 客户端，只需改 baseURL 即可切换服务商
 * 2. 流式响应通过 AsyncGenerator 封装，上层调用方用 for await 逐块读取
 * 3. 系统提示词 (system prompt) 定义 AI 助手的角色和行为约束
 */
export class OpenAICompatibleProvider implements LLMProvider {
  /** openai 官方客户端（仅需改 baseURL 即可对接各厂商） */
  private client: OpenAI;
  /** 当前默认模型名（构造时由服务商预设或显式传入） */
  private modelName: string;
  /** 解析后的 baseURL（构造时确定，用于轨迹「请求」节点展示真实端点，Q6b） */
  private resolvedBaseURL: string;

  /**
   * @param providerName - 服务商标识，如 'qwen' | 'deepseek' | 'zhipu' | 'ollama'
   * @param apiKey - API 密钥。Ollama 模式可传任意非空字符串（服务端忽略）
   * @param model - 模型名称，不传则用服务商默认模型
   * @param customBaseURL - 可选，覆盖预设的 baseURL（用于自定义 OpenAI 兼容端点）
   */
  constructor(
    providerName: LLMProviderName,
    apiKey: string,
    model?: string,
    customBaseURL?: string,
    proxy?: string,
  ) {
    const provider = (
      LLM_PROVIDERS as Record<string, { name: string; baseURL: string; defaultModel: string }>
    )[providerName];
    const baseURL = customBaseURL || provider.baseURL;
    this.resolvedBaseURL = baseURL;

    const clientOpts: any = {
      apiKey: apiKey || "ollama",
      baseURL,
    };

    // 代理支持：显式 proxy 参数 > 环境变量 HTTPS_PROXY/HTTP_PROXY
    const proxyUrl = proxy || process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
    if (proxyUrl) {
      try {
        const { HttpsProxyAgent } = require("https-proxy-agent");
        clientOpts.httpAgent = new HttpsProxyAgent(proxyUrl);
      } catch {
        /* https-proxy-agent not available */
      }
    }

    this.client = new OpenAI(clientOpts);
    this.modelName = model || provider.defaultModel;
  }

  /**
   * 流式对话
   *
   * 返回 AsyncIterable，调用方用 for await...of 逐块读取。
   * 每块包含一小段文本内容或工具调用片段。
   *
   * @param messages - 对话历史消息列表
   * @param options - 对话选项（模型、温度、工具列表等）
   * @returns 流式响应迭代器
   */
  async *chat(messages: Message[], options: ChatOptions): AsyncIterable<ChatChunk> {
    // 构造与 getRequestMeta 完全一致的请求体（共用一份逻辑，避免轨迹展示与实际调用分叉）
    const body = this.buildOpenAIBody(messages, options);

    // 调用 OpenAI 兼容的流式 API
    // stream: true 告诉服务端以 SSE 方式逐块返回
    // signal 属于 OpenAI SDK 的第二个 RequestOptions 参数（而非请求体），
    // 直接放在 body 里会触发 TS 类型错误（ChatCompletionCreateParamsStreaming 未声明该字段）。
    const stream = (await this.client.chat.completions.create(
      body as any,
      options.signal ? { signal: options.signal } : {},
    )) as any;

    /*
     * 流式响应处理：
     *
     * 服务端返回多个 chunk，每个 chunk 结构类似：
     * {
     *   choices: [{
     *     delta: {
     *       content: "我",        // 文本片段
     *       tool_calls: [...]     // 工具调用片段（分多 chunk 返回）
     *     },
     *     finish_reason: null     // 结束时为 "stop" 或 "tool_calls"
     *   }]
     * }
     *
     * 工具调用流式返回示例（以 read_file 为例）：
     * chunk 1: tool_calls: [{ index: 0, id: "call_abc", function: { name: "read_file" } }]
     * chunk 2: tool_calls: [{ index: 0, function: { arguments: '{"path"' } }]
     * chunk 3: tool_calls: [{ index: 0, function: { arguments: ':"/src/main.ts"}' } }]
     *
     * 我们需要按 index 聚合这些片段，才能得到完整的工具调用指令。
     */
    const toolCallAccumulator = new Map<number, { id: string; name: string; args: string }>();

    // 累加每块的顶层 usage（OpenAI 在 stream_options.include_usage=true 时于末块返回）：
    // 含 prompt_tokens / completion_tokens 与 prompt_tokens_details.cached_tokens（缓存命中）。
    let lastUsage:
      | { promptTokens?: number; completionTokens?: number; cacheReadTokens?: number }
      | undefined;
    let lastFinishReason: ChatChunk["finishReason"] = null;
    // #287：OpenAI 兼容流每块都带顶层 id/model/created；记录下来供轨迹展示与排障。
    let lastResponseMeta: ChatChunk["responseMeta"] | undefined;

    for await (const chunk of stream) {
      if (chunk.id || chunk.model || typeof chunk.created === "number") {
        lastResponseMeta = {
          id: typeof chunk.id === "string" ? chunk.id : undefined,
          model: typeof chunk.model === "string" ? chunk.model : undefined,
          created: typeof chunk.created === "number" ? chunk.created : undefined,
        };
      }
      const u = chunk.usage as
        | { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }
        | null
        | undefined;
      if (u) {
        lastUsage = {
          promptTokens: u.prompt_tokens,
          completionTokens: u.completion_tokens,
          cacheReadTokens: u.prompt_tokens_details?.cached_tokens,
        };
      }
      const choice = chunk.choices[0];
      if (!choice) continue;

      const delta = choice.delta;
      const finishReason = choice.finish_reason;
      if (choice.finish_reason) lastFinishReason = choice.finish_reason as ChatChunk["finishReason"];

      // ---- 聚合工具调用片段 ----
      if (delta.tool_calls) {
        for (const tcDelta of delta.tool_calls) {
          const idx = tcDelta.index;
          if (idx === undefined || idx === null) continue;

          let acc = toolCallAccumulator.get(idx);
          if (!acc) {
            acc = { id: "", name: "", args: "" };
            toolCallAccumulator.set(idx, acc);
          }

          // 第一个 chunk 带 id 和 name
          if (tcDelta.id) acc.id = tcDelta.id;
          if (tcDelta.function?.name) acc.name = tcDelta.function.name;
          // 后续 chunk 追加 arguments 片段
          if (tcDelta.function?.arguments) acc.args += tcDelta.function.arguments;
        }
      }

      // ---- 构建当前已聚合的工具调用列表 ----
      const accumulatedToolCalls: ToolCall[] = [];
      toolCallAccumulator.forEach((acc) => {
        if (acc.id) {
          // 只输出已经有 id 的（完整的调用）
          accumulatedToolCalls.push({
            id: acc.id,
            type: "function" as const,
            function: { name: acc.name, arguments: acc.args },
          });
        }
      });

      yield {
        content: delta.content || "",
        // #154 补链：ChatChunk 早已声明 reasoning_content（G1 深度思考），但本 provider 从未填充——
        // 思考模型（qwen3 系 / DeepSeek-R1 等）的推理全在 delta.reasoning_content 里，上层拿不到即视为丢失。
        reasoning_content: delta.reasoning_content || delta.reasoning || undefined,
        toolCalls: accumulatedToolCalls.length > 0 ? accumulatedToolCalls : undefined,
        finishReason: (finishReason as ChatChunk["finishReason"]) || null,
      responseMeta: lastResponseMeta,
      };
    }

    // 末块回传 usage（含缓存命中）：AgentLoop 据此填充 trace tokenUsage 与成本统计。
    if (lastUsage) {
      yield {
        content: "",
        toolCalls: undefined,
        finishReason: lastFinishReason,
        usage: lastUsage,
        responseMeta: lastResponseMeta,
      };
    }
  }

  /**
   * 构造与 chat() 完全一致的 OpenAI 请求体，供真实调用与轨迹「请求」节点共用同一份逻辑。
   */
  private buildOpenAIBody(messages: Message[], options: ChatOptions): any {
    const apiMessages = this.toOpenAIMessages(messages);
    const apiTools = options.tools ? this.toOpenAITools(options.tools) : undefined;
    const body: any = {
      model: options.model || this.modelName,
      messages: apiMessages,
      max_tokens: options.maxTokens,
      temperature: options.temperature,
      tools: apiTools,
      stream: true,
      // 要求 Provider 在流式末块回传 usage（含 prompt_tokens_details.cached_tokens 缓存命中），
      // 不兼容的本地服务（如部分 ollama 版本）会忽略未知字段，不会报错。
      stream_options: { include_usage: true },
    };
    // 思考强度：模型声明了 reasoningEfforts 且用户选了档位才下发（OpenAI 兼容 reasoning_effort）。
    // 不支持的 Provider 会忽略未知字段。
    if (options.reasoningEffort) body.reasoning_effort = options.reasoningEffort;
    return body;
  }

  /**
   * 轨迹「请求」节点：重建本次请求元数据（method/url/headers/body），不发真实网络调用（Q6b 修复）。
   * body 内 messages/tools 可能含文件内容，交由上层 buildTrace 统一脱敏后再落库。
   */
  getRequestMeta(messages: Message[], options: ChatOptions): LLMRequestMeta | null {
    const url = `${this.resolvedBaseURL.replace(/\/$/, "")}/chat/completions`;
    const body = this.buildOpenAIBody(messages, options);
    return {
      method: "POST",
      url,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer ***",
      },
      bodyPreview: JSON.stringify(body),
    };
  }

  /**
   * 计算消息的 token 数量（粗略估算）
   *
   * 精确计算需要使用 tiktoken 库，这里用一个简单的估算：
   * 中文：约 1.5 字符/token
   * 英文：约 4 字符/token
   * 混合内容取平均值：约 3 字符/token（偏保守）
   *
   * Phase 2 将引入精确的 token 计数。
   */
  async countTokens(messages: Message[], model: string): Promise<number> {
    let totalChars = 0;
    for (const msg of messages) {
      const content = typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content);
      totalChars += content.length;
    }
    // 保守估算：每 3 个字符算 1 个 token
    return Math.ceil(totalChars / 3);
  }

  /**
   * 是否支持 Function Calling（工具调用）
   *
   * 所有 OpenAI 兼容的模型都支持 Function Calling。
   * 这是 AI 编程工具能执行文件读写、命令执行等操作的基础。
   */
  supportsFunctionCalling(): boolean {
    return true;
  }

  /**
   * 将内部 Message 格式转换为 OpenAI API 格式
   *
   * 内部格式是统一的消息结构，需要转为 OpenAI API 期望的格式：
   * - role: system | user | assistant | tool
   * - content: 文本或内容块数组
   * - tool_call_id: 工具调用结果的关联 ID
   * - tool_calls: assistant 消息中的工具调用指令
   */
  private toOpenAIMessages(
    messages: Message[],
  ): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
    // #159 根因修复：发送前统一兜底工具调用协议——剔除孤儿 tool 消息、剥离悬空
    // tool_calls、为每条 tool 消息补 name，确保 Kimi / DeepSeek 等严格模型不会 400。
    const sanitized = sanitizeToolConversation(messages);
    return sanitized.map((msg) => {
      const base: Record<string, unknown> = {
        role: msg.role,
        content:
          typeof msg.content === "string"
            ? msg.content
            : msg.content?.map((block) => ({
                type: block.type,
                text: block.text,
                image_url: block.image_url,
              })) || "",
      };

      // 工具调用结果需要关联原始调用 ID
      if (msg.tool_call_id) {
        base.tool_call_id = msg.tool_call_id;
      }
      if (msg.name) {
        base.name = msg.name;
      }

      // Assistant 消息可能包含工具调用指令
      if (msg.tool_calls && msg.tool_calls.length > 0) {
        base.tool_calls = msg.tool_calls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.function.name,
            arguments: tc.function.arguments,
          },
        }));
      }

      return base as unknown as OpenAI.Chat.Completions.ChatCompletionMessageParam;
    });
  }

  /**
   * 将内部 ToolDefinition 格式转换为 OpenAI API 的 tools 参数
   *
   * OpenAI Function Calling 的 tools 参数格式：
   * [{
   *   type: "function",
   *   function: {
   *     name: "工具名称",
   *     description: "工具描述（LLM 根据此描述决定何时调用）",
   *     parameters: { ... JSON Schema ... }  // LLM 根据此 Schema 生成参数
   *   }
   * }]
   */
  private toOpenAITools(tools: ToolDefinition[]) {
    return tools.map((tool) => ({
      type: "function" as const,
      function: {
        name: tool.function.name,
        description: tool.function.description,
        parameters: tool.function.parameters,
      },
    }));
  }
}
