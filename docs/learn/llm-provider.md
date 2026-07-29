# LLM Provider：统一对接各家大模型的适配层

> 本文讲什么：本项目如何用一个统一的 `LLMProvider` 接口，把 OpenAI / 通义千问 / DeepSeek / 智谱 / Kimi / Claude / 本地 Ollama 等完全不同的 API 收敛成同一套调用方式。读完你能看懂「流式输出」「Function Calling（工具调用）」「本地模型接入」三个核心机制在本项目里是怎么落地的。
>
> 前置阅读：
> - [/learn/learning-guide](./learning-guide.md) 的 §2「LLM Provider 与 Token」
> - [/learn/agent-development](./agent-development.md) 的 §3「工具系统」——本文的 Function Calling 正是工具系统能干活的前提

---

## 1. 为什么需要 Provider 适配层

不同厂商的 API 协议并不统一：

- OpenAI 系（含国内 qwen/deepseek/zhipu/kimi）走 `/v1/chat/completions`，用 SSE 流式；
- Anthropic Claude 走 `/v1/messages`，请求头要带 `x-api-key` 与 `anthropic-version`，消息格式也不同；
- 本地 Ollama 只是把 OpenAI 协议在 `localhost:11434` 上又实现了一遍。

如果让 Agent 主循环（`AgentLoop`）直接 `fetch` 各家接口，代码会充斥 `if (claude) ... else if (qwen) ...`。本项目用**工厂 + 接口**把差异关进适配层：

```
            ┌─────────────────────────────────────┐
   AgentLoop │   LLMProvider (统一接口)            │
   (run/exec)│   chat() / countTokens() /          │
             │   supportsFunctionCalling()         │
             └───────────────┬─────────────────────┘
                             │ 面向接口编程
            ┌────────────────┴────────────────┐
            │                                  │
   OpenAICompatibleProvider            AnthropicProvider
   (一套实现覆盖 qwen/deepseek/         (仅 Claude 一家，
    zhipu/moonshot/openai/ollama)        协议差异太大独立实现)
```

> 💡 一句话记住：上层只认 `LLMProvider` 接口，换模型 = 换一个 provider 实例，Agent 主循环一行不改。

---

## 2. LLMProvider 接口：三个方法

接口定义在 `packages/core/src/types/llm.ts:57`：

```ts
// types/llm.ts:57-66
export interface LLMProvider {
  /** 流式对话 */
  chat(messages: Message[], options: ChatOptions): AsyncIterable<ChatChunk>;
  /** 计算 token 数 */
  countTokens(messages: Message[], model: string): Promise<number>;
  /** 是否支持 Function Calling */
  supportsFunctionCalling(): boolean;
}
```

三个方法各管一件事：

| 方法 | 返回 | 作用 |
|------|------|------|
| `chat()` | `AsyncIterable<ChatChunk>` | 核心是它——把对话历史交给模型，流式吐回内容/工具调用 |
| `countTokens()` | `Promise<number>` | 粗略估算 token 数，供 `AgentLoop` 决定何时裁剪历史（`agent-loop.ts` 的 `trimMessages`） |
| `supportsFunctionCalling()` | `boolean` | 本项目所有 provider 都返回 `true`（工具调用是 Agent 的基础能力） |

> 💡 为什么 `chat()` 返回 `AsyncIterable` 而不是 `Promise<string>`？因为 LLM 是「逐字生成」的，包成异步迭代器上层就能 `for await` 实时渲染，不用等整段生成完。详见 §5。

`ChatOptions`（`types/llm.ts:36`）是调用参数袋：

```ts
export interface ChatOptions {
  model: string;
  maxTokens?: number;
  temperature?: number;
  tools?: ToolDefinition[];   // 工具定义，Function Calling 用
  stream?: boolean;
  proxy?: string;             // HTTP/HTTPS 代理
  signal?: AbortSignal;       // 取消信号（§18.6.1 H1，可中断流式请求）
}
```

---

## 3. ChatChunk：流式返回的「一块」数据

`chat()` 每次 `yield` 出来的就是 `ChatChunk`（`types/llm.ts:46`）：

```ts
// types/llm.ts:46-55
export interface ChatChunk {
  content: string;
  /** 当前 chunk 中的工具调用片段（跨 chunk 聚合后的完整状态） */
  toolCalls?: ToolCall[];
  finishReason: "stop" | "tool_calls" | "length" | null;
  /** 推理过程（o1 / DeepSeek-R1 / Qwen-QwQ 在 content 之前先吐 reasoning） */
  reasoning_content?: string;
  /** 用量统计（成本透明 §10.7） */
  usage?: { promptTokens?: number; completionTokens?: number };
}
```

逐字段说明：

| 字段 | 含义 | 何时非空 |
|------|------|---------|
| `content` | 本次吐出的文本片段 | 模型正常说话时，每个 chunk 一小段 |
| `toolCalls` | 已聚合的工具调用（含 id/name/arguments） | 模型决定调工具时；流式分段到达，provider 内部按 index 累积 |
| `finishReason` | 这段流为什么结束 | 流末尾：`stop`=正常结束，`tool_calls`=因调工具而结束，`length`=触到 maxTokens 截断，`null`=还在生成 |
| `reasoning_content` | 推理过程（「深度思考」） | 仅推理模型（o1/R1/QwQ）有，普通模型为空；`agent-loop.ts` 把它转成 `thinking` 事件 |
| `usage` | 真实 token 用量 | 部分 provider 在最后一个 chunk 回带；缺失时 `AgentLoop` 用 `countTokens` 估算 |

> ⚠️ 注意：`toolCalls` 在流式返回里是**跨多个 chunk 累积**的。一个 `read_file` 的工具调用可能分 3 个 chunk 才到齐（先 id+name，再分段 arguments），provider 必须把它们拼回完整 JSON——这是 §6 的重点。

---

## 4. 工厂 createProvider：按名字选实现

工厂方法在 `packages/core/src/llm/providers.ts:40`，逻辑极简——Anthropic 走专属类，其余全交给 `OpenAICompatibleProvider`：

```ts
// providers.ts:47-51
if (provider === "anthropic") {
  return new AnthropicProvider(apiKey, model || "claude-sonnet-4-20250514");
}
return new OpenAICompatibleProvider(provider as any, apiKey, model, customBaseURL, proxy);
```

调用方只需传「服务商标识 + apiKey」即可，baseURL、默认模型由预设兜底。还提供了两个便利工厂：

- `createProviderFromEnv()`（`providers.ts:88`）：按环境变量 `DEEPSEEK_API_KEY` / `QWEN_API_KEY` / `ZHIPU_API_KEY` … 自动探测用哪家；
- `listProviders()`（`providers.ts:56`）：列出全部预设，供 UI 渲染下拉框。

厂商对照表（来自 `LLM_PROVIDERS`，见 §5）：

| provider 名 | 服务商 | 默认模型 | 实现类 |
|-------------|--------|----------|--------|
| `qwen` | 通义千问 | qwen-plus | OpenAICompatibleProvider |
| `deepseek` | DeepSeek | deepseek-chat | OpenAICompatibleProvider |
| `zhipu` | 智谱 GLM | glm-4-flash | OpenAICompatibleProvider |
| `moonshot` | Kimi | moonshot-v1-8k | OpenAICompatibleProvider |
| `openai` | OpenAI | gpt-4o-mini | OpenAICompatibleProvider |
| `ollama` | 本地 Ollama | qwen2.5:7b | OpenAICompatibleProvider |
| `anthropic` | Claude | claude-sonnet-4 | AnthropicProvider |

> 💡 一个类覆盖 6 家——这是「OpenAI 兼容协议」红利：国内主流厂商的 Chat Completions API 与 OpenAI 字节级兼容，仅 `baseURL` 不同（`openai-compatible-provider.ts` 顶部注释）。

---

## 5. OpenAICompatibleProvider 适配的厂商清单

预设写在 `openai-compatible-provider.ts:36` 的 `LLM_PROVIDERS` 常量里：

```ts
// openai-compatible-provider.ts:36-67 (节选)
export const LLM_PROVIDERS = {
  qwen:     { name: "通义千问 (Qwen)",  baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1", defaultModel: "qwen-plus" },
  deepseek: { name: "DeepSeek",         baseURL: "https://api.deepseek.com/v1",                        defaultModel: "deepseek-chat" },
  zhipu:    { name: "智谱 GLM",         baseURL: "https://open.bigmodel.cn/api/paas/v4",               defaultModel: "glm-4-flash" },
  moonshot: { name: "Moonshot (Kimi)",  baseURL: "https://api.moonshot.cn/v1",                         defaultModel: "moonshot-v1-8k" },
  openai:   { name: "OpenAI",           baseURL: "https://api.openai.com/v1",                         defaultModel: "gpt-4o-mini" },
  ollama:   { name: "Ollama (本地)",     baseURL: getOllamaBaseURL(),                                  defaultModel: "qwen2.5:7b" },
} as const;
```

它底层直接 `new OpenAI(clientOpts)`（官方 `openai` npm 包，`openai-compatible-provider.ts:134`），只改 `baseURL` 就切换厂商。也支持 `customBaseURL` 参数覆盖预设——方便接自建代理。

---

## 6. 流式输出：AsyncIterable 与 SSE 的关系

`chat()` 内部向服务端发 `stream: true`，服务端用 **SSE（Server-Sent Events）** 逐块推送；provider 把 SSE 流「翻译」成 `AsyncGenerator`，上层 `for await` 即可逐块拿 `ChatChunk`：

```
LLM 服务端                provider.chat()                 AgentLoop
──────────               ────────────────               ─────────
SSE chunk1 ─┐
SSE chunk2 ─┼─→ 解析/聚合 ─→ yield ChatChunk ─→ for await (chunk of provider.chat(...))
SSE chunk3 ─┘   (拼 toolCalls)             (实时渲染文本/工具调用)
   ...
[DONE]    ─→ 结束迭代
```

关键代码（`openai-compatible-provider.ts:159`）——注意 `stream: true` 放进请求体，`signal` 放进第二个参数（避免 TS 类型报错，见源码注释）：

```ts
const stream = await this.client.chat.completions.create(
  { model: options.model || this.modelName, messages: apiMessages,
    max_tokens: options.maxTokens, temperature: options.temperature,
    tools: apiTools, stream: true },
  options.signal ? { signal: options.signal } : {},
);
```

> 💡 SSE 是「传输层」，AsyncIterable 是「代码层」。本项目用 AsyncIterable 把 SSE 的逐块特性暴露给上层，UI（CLI/Desktop）拿到 `text` 事件就即时刷新，用户看到字一个一个蹦出来。

---

## 7. Function Calling：把 tool_calls 解析成结构化指令

这是工具系统能干活的根。流程：

1. `AgentLoop` 把全部工具的 `definition` 作为 `options.tools` 传入 `chat()`；
2. 模型返回 `tool_calls`（分多 chunk 到达）；
3. provider 按 `index` 把碎片拼成一个完整 `ToolCall`（`{ id, type:"function", function:{ name, arguments } }`）。

`openai-compatible-provider.ts:192` 的累积器是核心：

```ts
// openai-compatible-provider.ts:192-218 (节选)
const toolCallAccumulator = new Map<number, { id: string; name: string; args: string }>();
for await (const chunk of stream) {
  if (delta.tool_calls) {
    for (const tcDelta of delta.tool_calls) {
      const idx = tcDelta.index;
      let acc = toolCallAccumulator.get(idx) ?? { id: "", name: "", args: "" };
      if (tcDelta.id) acc.id = tcDelta.id;
      if (tcDelta.function?.name) acc.name = tcDelta.function.name;
      if (tcDelta.function?.arguments) acc.args += tcDelta.function.arguments; // 分段拼接
      toolCallAccumulator.set(idx, acc);
    }
  }
  // 把累积结果包成 ChatChunk 的 toolCalls 字段 yield 出去
}
```

最后 `AgentLoop` 拿到 `finalToolCalls`，用 `JSON.parse(tc.function.arguments)` 还原参数，再 `toolRegistry.execute(name, params, context)` 真正执行（见《tools-system.md》）。

> ⚠️ `arguments` 是 **JSON 字符串**不是对象——流式分段到达时只能字符串拼接，聚合完才能 `JSON.parse`。`agent-loop.ts:700` 的解析若失败会降级为空对象 `{}`。

Anthropic 侧同理但更省事：Claude 在 `message_stop` 事件时一次性把累积的 `tool_use` 块归一为 `toolCalls` 回传（`anthropic-provider.ts:176-195`），不用逐块拼。

---

## 8. 本地模型接入：Ollama

Ollama 只是把 OpenAI 协议跑在本地，所以**复用 `OpenAICompatibleProvider`**，只改 `baseURL`：

```ts
// openai-compatible-provider.ts:77-82
function getOllamaBaseURL(): string {
  const host = process.env.OLLAMA_HOST || "localhost:11434";
  const url = host.startsWith("http") ? host : `http://${host}`;
  return url.endsWith("/v1") ? url : `${url}/v1`;
}
```

接入方式：

```ts
// 无需真实 key，传占位串 "ollama" 即可（客户端构造时 apiKey || "ollama"，见 :119）
const provider = createProvider("ollama", "ollama", "qwen2.5:7b");
// 或自定义端点：
const provider = createProvider("openai", "sk-任意", "本地模型名", "http://my-host:8000/v1");
```

要点：

- `OLLAMA_HOST` 可覆盖地址（如 `192.168.1.10:11434`）；
- apiKey 传任意非空串（服务端忽略，但客户端要求非空）；
- 默认模型 `qwen2.5:7b`，需本地已 `ollama pull` 过；
- 走 HTTP 无 TLS，适合内网/离线开发调试。

---

## 9. Anthropic 适配简述（差异点）

`AnthropicProvider`（`anthropic-provider.ts:34`）单独实现，差异主要有三：

1. **system 单独抽字段**：OpenAI 把 system 当普通 `role:system` 消息，Anthropic 要求放进顶层 `system` 字段（`anthropic-provider.ts:63-100` 把 system 消息剥离合并）；
2. **相邻同角色合并**：Anthropic 不允许连续相同 role，provider 在 `:76-83` 合并；
3. **工具格式不同**：OpenAI 用 `tools:[{type:"function",function:{...}}]`，Anthropic 用 `tools:[{name, description, input_schema}]`（`anthropic-provider.ts:87-92` 转换）。

接口层面二者完全等价——`AgentLoop` 不感知差异。

---

## 10. 关键源码地图

- `packages/core/src/types/llm.ts` —— `LLMProvider` / `ChatChunk` / `ChatOptions` / `Message` / `ToolCall` 类型定义
- `packages/core/src/llm/providers.ts` —— 工厂 `createProvider` / `createProviderFromEnv` / `listProviders`
- `packages/core/src/llm/openai-compatible-provider.ts` —— `OpenAICompatibleProvider` + `LLM_PROVIDERS` 厂商预设 + 流式聚合
- `packages/core/src/llm/anthropic-provider.ts` —— `AnthropicProvider`（SSE 解析 + 格式转换）
- `packages/core/src/agent/agent-loop.ts` —— 调用 `provider.chat()` 的主循环、`retryChat` 流式透传、`reasoning_content` 转 `thinking`
- `packages/core/src/index.ts` —— 对外导出 `createProvider` / `OpenAICompatibleProvider` / `AnthropicProvider` / `LLM_PROVIDERS`

> 对照 Java 实现在 `ai-coding-tool-java/`，结构一一对应（双栈策略：TS 先跑通验证架构）。
