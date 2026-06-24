import type { LLMProvider, ChatChunk, Message, ChatOptions, ToolCall } from '../index';

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';

interface AnthropicContent {
  type: 'text' | 'tool_use';
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
}

interface AnthropicMessage {
  role: string;
  content: string | AnthropicContent[];
}

export class AnthropicProvider implements LLMProvider {
  private apiKey: string;
  private model: string;

  constructor(apiKey: string, model: string = 'claude-sonnet-4-20250514') {
    this.apiKey = apiKey;
    this.model = model;
  }

  async *chat(messages: Message[], options: ChatOptions): AsyncGenerator<ChatChunk> {
    const model = options.model || this.model;

    // 从 messages 提取 system prompt（Anthropic 使用单独的 system 字段）
    let systemPrompt: string | undefined;
    const anthropicMessages: AnthropicMessage[] = [];

    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m.role === 'system') {
        systemPrompt = (systemPrompt || '') + m.content + '\n';
        continue;
      }
      // 将 OpenAI 格式角色转为 Anthropic 格式
      const role = m.role === 'assistant' ? 'assistant' : 'user';
      const content = typeof m.content === 'string' ? m.content : '';
      const prev = anthropicMessages.length > 0
        ? anthropicMessages[anthropicMessages.length - 1] : null;
      if (prev && prev.role === role) {
        const prevContent = typeof prev.content === 'string' ? prev.content : '';
        prev.content = prevContent + '\n' + content;
      } else {
        anthropicMessages.push({ role, content });
      }
    }

    // 将工具定义转为 Anthropic 格式
    const anthropicTools = options.tools?.map((t) => ({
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
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(body),
    };
    if (proxyUrl) {
      try {
        const { HttpsProxyAgent } = require('https-proxy-agent');
        (fetchOptions as any).dispatcher = new HttpsProxyAgent(proxyUrl);
      } catch { /* proxy not available */ }
    }

    const response = await fetch(ANTHROPIC_API_URL, fetchOptions);
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Anthropic API error ${response.status}: ${errText.substring(0, 200)}`);
    }

    if (!response.body) throw new Error('No response body');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    const accumulatedToolCalls: Map<string, { name: string; input: string }> = new Map();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6);
        if (data === '[DONE]') continue;

        try {
          const event = JSON.parse(data);
          if (event.type === 'content_block_start') {
            if (event.content_block?.type === 'tool_use') {
              const id = event.content_block.id;
              const name = event.content_block.name;
              accumulatedToolCalls.set(id, { name, input: '' });
            }
          } else if (event.type === 'content_block_delta') {
            const delta = event.delta;
            if (delta?.type === 'text_delta') {
              fullText += delta.text || '';
              yield { content: delta.text || '', finishReason: null };
            } else if (delta?.type === 'input_json_delta') {
              const index = event.index;
              // Find the tool call by index
              const keys = Array.from(accumulatedToolCalls.keys());
              if (index < keys.length) {
                const tc = accumulatedToolCalls.get(keys[index]);
                if (tc) tc.input += delta.partial_json || '';
              }
            }
          } else if (event.type === 'content_block_stop') {
            // Tool use block completed
          } else if (event.type === 'message_stop') {
            // Build tool calls from accumulated data
            const toolCalls: ToolCall[] = [];
            for (const [id, tc] of accumulatedToolCalls) {
              try {
                const args = JSON.parse(tc.input);
                toolCalls.push({
                  id,
                  type: 'function',
                  function: { name: tc.name, arguments: JSON.stringify(args) },
                });
              } catch { /* incomplete JSON */ }
            }
            if (toolCalls.length > 0) {
              yield { content: fullText, toolCalls, finishReason: 'tool_calls' };
            } else {
              yield { content: fullText, finishReason: 'stop' };
            }
          }
        } catch { /* skip malformed SSE lines */ }
      }
    }

    if (fullText) {
      yield { content: fullText, finishReason: 'stop' };
    }
  }

  async countTokens(messages: Message[], _model?: string): Promise<number> {
    return messages.reduce((sum, m) => sum + Math.ceil((m.content?.length || 0) / 3.5), 0);
  }

  private resolveProxy(proxy?: string): string | undefined {
    return proxy || process.env.HTTPS_PROXY || process.env.HTTP_PROXY || undefined;
  }

  supportsFunctionCalling(): boolean {
    return true; // Claude 支持 tool use (Function Calling 等效)
  }
}
