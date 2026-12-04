#!/usr/bin/env node
/**
 * 墨坊 MoForge - CLI Entry Point
 *
 * 命令行入口，使用 Commander.js 解析命令行参数。
 *
 * 当前支持的子命令：
 *   moforge chat      - 启动交互式对话（Phase 1 交付形式）
 *   moforge chat --model qwen-plus --key sk-xxx
 *
 * 后续 Phase 将扩展：
 *   moforge agent     - Agent 模式（带工具调用）
 *   moforge serve     - 启动桌面应用的 IPC 服务
 */

import { Command } from 'commander';
import { startChatLoop } from './chat-loop';
import { type LLMProviderName, brandEnv, configStore } from '@moforge/core';

const program = new Command();

program
  .name('moforge')
  .description('墨坊 - 命令行工具')
  .version('0.1.0');

program
  .command('chat')
  .description('启动交互式对话 (REPL)')
  .option('-p, --provider <provider>', 'LLM 服务商 (qwen|deepseek|zhipu|moonshot|openai|ollama|anthropic)')
  .option('-m, --model <model>', '模型名称（不传则使用服务商默认模型）')
  .option('-k, --key <key>', 'API Key。注意：--key 会把密钥暴露到进程列表与 Shell 历史，建议改用环境变量 MOFORGE_API_KEY（旧 AI_TOOL_API_KEY 兼容）或交互输入')
  .option('-b, --base-url <url>', '自定义 API 端点（覆盖预设 baseURL）')
  .option('--rag', '启用 RAG 语义代码搜索和会话记忆')
  .action(async (options) => {
    // 优先级：命令行参数 > 环境变量 > 配置文件 (~/.moforge/config.json)
    let providerName = (options.provider || null) as LLMProviderName | null;
    let apiKey = options.key || brandEnv("API_KEY") || null;
    let model = options.model || null;
    let baseURL = options.baseUrl || null;

    // 从配置文件加载（作为最低优先级兜底）
    if (!providerName || !apiKey) {
      try {
        const savedProvider = await configStore.getActiveProvider();
        if (!providerName) {
          const cfg = await configStore.load();
          providerName = cfg.activeProvider as LLMProviderName;
        }
        if (!apiKey && savedProvider.apiKey) {
          apiKey = savedProvider.apiKey;
        }
        if (!model && savedProvider.model) {
          model = savedProvider.model;
        }
        if (!baseURL && savedProvider.baseURL) {
          baseURL = savedProvider.baseURL;
        }
      } catch { /* config file not found or invalid, use defaults */ }
    }

    if (!providerName) providerName = 'qwen';

    // 从环境变量兜底
    if (!apiKey) apiKey = getAPIKeyForProvider(providerName);
    const isOllama = providerName === 'ollama';
    if (!apiKey && isOllama) apiKey = 'ollama';

    if (!apiKey && !isOllama) {
      console.log('提示：未找到 API Key。');
      console.log('你可以先进入应用，然后使用 /model 命令配置 API Key。');
      console.log('配置方式：');
      console.log('  1. 命令行参数: moforge chat --key sk-xxx');
      console.log('  2. 环境变量:   export QWEN_API_KEY=sk-xxx');
      console.log('  3. 配置文件:   ' + configStore.getConfigPath());
      console.log('  4. 应用内命令: /model <服务商> <API Key>');
      console.log('');
      console.log('支持的服务商: qwen, deepseek, zhipu, moonshot, openai, anthropic, ollama');
      console.log('');
    }

    await startChatLoop({
      providerName,
      apiKey,
      model: model || getDefaultModel(providerName),
      customBaseURL: baseURL,
      enableRag: !!options.rag,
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
    case 'anthropic':
      return process.env.ANTHROPIC_API_KEY || '';
    default:
      return '';
  }
}

/**
 * 获取服务商的默认模型
 */
function getDefaultModel(provider: LLMProviderName): string {
  const defaults: Record<string, string> = {
    qwen: 'qwen-plus',
    deepseek: 'deepseek-chat',
    zhipu: 'glm-4-flash',
    moonshot: 'moonshot-v1-8k',
    openai: 'gpt-4o-mini',
    ollama: 'qwen2.5:7b',
    anthropic: 'claude-sonnet-4-20250514',
  };
  return defaults[provider] ?? 'qwen-plus';
}
