/**
 * AI Coding Tool - CLI Entry Point
 *
 * 命令行入口，使用 Commander.js 解析命令行参数。
 *
 * 当前支持的子命令：
 *   aitool chat      - 启动交互式对话（Phase 1 交付形式）
 *   aitool chat --model qwen-plus --key sk-xxx
 *
 * 后续 Phase 将扩展：
 *   aitool agent     - Agent 模式（带工具调用）
 *   aitool serve     - 启动桌面应用的 IPC 服务
 */

import { Command } from 'commander';
import { startChatLoop } from './chat-loop';
import { type LLMProviderName } from '@ai-tool/core';

const program = new Command();

program
  .name('aitool')
  .description('AI 编程助手 - 命令行工具')
  .version('0.1.0');

program
  .command('chat')
  .description('启动交互式对话 (REPL)')
  .option('-p, --provider <provider>', 'LLM 服务商 (qwen|deepseek|zhipu|moonshot|openai|ollama)', 'qwen')
  .option('-m, --model <model>', '模型名称（不传则使用服务商默认模型）')
  .option('-k, --key <key>', 'API Key（也可通过环境变量设置）')
  .option('-b, --base-url <url>', '自定义 API 端点（覆盖预设 baseURL）')
  .action(async (options) => {
    const providerName = options.provider as LLMProviderName;

    // Ollama 模式：无需真实 API Key，用占位符
    const isOllama = providerName === 'ollama';
    const apiKey = options.key
      || getAPIKeyForProvider(providerName)
      || (isOllama ? 'ollama' : '');

    if (!apiKey && !isOllama) {
      console.error('错误：未找到 API Key。');
      console.error('请通过以下方式之一提供 API Key：');
      console.error('  1. 命令行参数: aitool chat --key sk-xxx');
      console.error('  2. 环境变量:   export QWEN_API_KEY=sk-xxx');
      console.error('  3. 环境变量:   export DEEPSEEK_API_KEY=sk-xxx');
      console.error('');
      console.error('支持的国内服务商:');
      console.error('  通义千问 (qwen):     https://dashscope.aliyun.com/');
      console.error('  DeepSeek (deepseek): https://platform.deepseek.com/');
      console.error('  智谱GLM (zhipu):     https://open.bigmodel.cn/');
      process.exit(1);
    }

    await startChatLoop({
      providerName,
      apiKey,
      model: options.model || getDefaultModel(providerName),
      customBaseURL: options.baseUrl,
    });
  });

program.parse();

/**
 * 根据服务商名称从环境变量获取 API Key
 */
function getAPIKeyForProvider(provider: LLMProviderName): string {
  switch (provider) {
    case 'qwen':
      return process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY || '';
    case 'deepseek':
      return process.env.DEEPSEEK_API_KEY || '';
    case 'zhipu':
      return process.env.ZHIPU_API_KEY || '';
    case 'moonshot':
      return process.env.MOONSHOT_API_KEY || '';
    case 'openai':
      return process.env.OPENAI_API_KEY || '';
    case 'ollama':
      return 'ollama'; // Ollama 无需真实 API Key
    default:
      return '';
  }
}

/**
 * 获取服务商的默认模型
 */
function getDefaultModel(provider: LLMProviderName): string {
  const defaults: Record<LLMProviderName, string> = {
    qwen: 'qwen-plus',
    deepseek: 'deepseek-chat',
    zhipu: 'glm-4-flash',
    moonshot: 'moonshot-v1-8k',
    openai: 'gpt-4o-mini',
    ollama: 'qwen2.5:7b',
  };
  return defaults[provider];
}
