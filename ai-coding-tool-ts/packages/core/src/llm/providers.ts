/**
 * LLM Provider 工厂方法
 *
 * 根据配置创建对应的 LLM Provider 实例。
 * 设计为工厂模式：调用方只需指定服务商名称和 API Key，
 * 工厂自动处理好 baseURL、默认模型等细节。
 *
 * 类比 Java 中的工厂模式（Factory Pattern）：
 * - 产品接口: LLMProvider
 * - 具体产品: OpenAICompatibleProvider（一个类覆盖所有服务商）
 * - 工厂方法: createProvider()
 */

import {
  OpenAICompatibleProvider,
  LLM_PROVIDERS,
  type LLMProviderName,
} from './openai-compatible-provider';
import { AnthropicProvider } from './anthropic-provider';
import type { LLMProvider } from '../index';

/**
 * 创建 LLM Provider 实例
 *
 * @param provider - 服务商标识 ('qwen' | 'deepseek' | 'zhipu' | 'moonshot' | 'openai' | 'ollama')
 * @param apiKey - API 密钥（Ollama 模式可传任意占位字符串如 "ollama"）
 * @param model - 模型名称（可选，不传则使用服务商默认模型）
 * @param customBaseURL - 可选，覆盖预设的 baseURL
 *
 * 使用示例：
 *   // 云端模型
 *   const provider = createProvider('qwen', 'sk-xxx', 'qwen-plus');
 *
 *   // 本地 Ollama
 *   const provider = createProvider('ollama', 'ollama', 'qwen2.5:7b');
 *
 *   // 自定义端点（如自建代理）
 *   const provider = createProvider('openai', 'sk-xxx', 'gpt-4o', 'https://my-proxy.com/v1');
 */
export function createProvider(
  provider: LLMProviderName,
  apiKey: string,
  model?: string,
  customBaseURL?: string,
  proxy?: string,
): LLMProvider {
  if (provider === 'anthropic') {
    return new AnthropicProvider(apiKey, model || 'claude-sonnet-4-20250514');
  }
  return new OpenAICompatibleProvider(provider as any, apiKey, model, customBaseURL, proxy);
}

/**
 * 列出所有可用的 Provider 预设信息
 */
export function listProviders(): Array<{
  id: string;
  name: string;
  baseURL: string;
  defaultModel: string;
}> {
  const list: Array<{ id: string; name: string; baseURL: string; defaultModel: string }> = Object.entries(LLM_PROVIDERS).map(([id, info]) => ({
    id,
    name: info.name,
    baseURL: info.baseURL,
    defaultModel: info.defaultModel,
  }));
  list.push({
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    baseURL: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
  });
  return list;
}

/**
 * 从环境变量自动检测并创建 Provider
 *
 * 检查顺序：检查各个服务商是否有对应的 API Key 环境变量。
 * 典型的 .env 文件配置示例：
 *   DEEPSEEK_API_KEY=sk-xxx
 *   QWEN_API_KEY=sk-xxx
 *
 * 如果检测到 Ollama 服务可连通，也将其加入备选。
 */
export function createProviderFromEnv(): LLMProvider | null {
  // 优先检查 DeepSeek（性价比高，国内首选）
  if (process.env.DEEPSEEK_API_KEY) {
    return createProvider('deepseek', process.env.DEEPSEEK_API_KEY);
  }
  // 其次检查通义千问（阿里系，稳定可靠）
  if (process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY) {
    return createProvider(
      'qwen',
      process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY!,
    );
  }
  // 检查智谱 GLM
  if (process.env.ZHIPU_API_KEY) {
    return createProvider('zhipu', process.env.ZHIPU_API_KEY);
  }
  // 检查 Moonshot (Kimi)
  if (process.env.MOONSHOT_API_KEY) {
    return createProvider('moonshot', process.env.MOONSHOT_API_KEY);
  }
  // 检查 OpenAI
  if (process.env.OPENAI_API_KEY) {
    return createProvider('openai', process.env.OPENAI_API_KEY);
  }
  // 检查 Anthropic Claude
  if (process.env.ANTHROPIC_API_KEY) {
    return createProvider('anthropic', process.env.ANTHROPIC_API_KEY);
  }
  return null;
}
