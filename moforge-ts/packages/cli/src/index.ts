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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import type { LLMProviderName } from '@moforge/core';

/**
 * v3 §5.2：CLI 必须在加载 core 之前确定数据目录。
 * core 的 DATA_DIR 是 import 时求值的模块常量，静态 import 会让引导失效。
 */
async function ensureCliDataDir(): Promise<void> {
  if ((process.env.MOFORGE_DATA_DIR ?? process.env.MOFANG_DATA_DIR)?.trim()) return;
  const bootstrapFile = path.resolve(__dirname, '..', '..', 'web', 'moforge.data-dir.json');
  let value: { version: 1; mode: 'home' | 'install' | 'custom'; root?: string; perUser: boolean; createdAt: string } | null = null;
  try {
    const raw = JSON.parse(fs.readFileSync(bootstrapFile, 'utf8'));
    if (raw?.version === 1 && ['home', 'install', 'custom'].includes(raw.mode)) value = raw;
  } catch { /* 未配置 */ }

  if (!value) {
    const rl = readline.createInterface({ input, output });
    const answer = (await rl.question('选择数据目录 [1] 用户目录(默认) / [2] 安装目录 runData / [3] 自定义绝对路径：')).trim();
    rl.close();
    if (answer === '2') {
      value = { version: 1, mode: 'install', root: path.join(path.resolve(__dirname, '..', '..', '..'), 'runData'), perUser: true, createdAt: new Date().toISOString() };
    } else if (answer === '3') {
      const root = (await (async () => {
        const r2 = readline.createInterface({ input, output });
        const p = (await r2.question('请输入绝对路径：')).trim();
        r2.close();
        return p;
      })());
      if (!path.isAbsolute(root)) throw new Error('必须是绝对路径');
      value = { version: 1, mode: 'custom', root, perUser: true, createdAt: new Date().toISOString() };
    } else {
      value = { version: 1, mode: 'home', perUser: false, createdAt: new Date().toISOString() };
    }
    fs.mkdirSync(path.dirname(bootstrapFile), { recursive: true });
    fs.writeFileSync(bootstrapFile, JSON.stringify(value, null, 2) + '\n', 'utf8');
  }

  if (value.mode === 'home') {
    const home = os.homedir();
    const candidates = ['.moforge', '.mofang', '.ai-coding-tool'].map((n) => path.join(home, n));
    const hasData = (d: string) => {
      try { return fs.existsSync(path.join(d, 'config.json')) || fs.existsSync(path.join(d, 'sessions.db')); } catch { return false; }
    };
    process.env.MOFORGE_DATA_DIR = candidates.find(hasData) || candidates.find((d) => fs.existsSync(d)) || path.join(home, '.moforge');
  } else {
    const root = path.resolve(String(value.root || ''));
    process.env.MOFORGE_DATA_DIR = value.perUser ? path.join(root, process.env.USERNAME || process.env.USER || 'default') : root;
  }
}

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
    await ensureCliDataDir();
    // v3：core 必须在此处才加载（此时 MOFORGE_DATA_DIR 已注入），静态 import 会让引导失效。
    const { startChatLoop } = await import('./chat-loop');
    const { brandEnv, configStore } = await import('@moforge/core');
    // 优先级：命令行参数 > 环境变量 > 配置文件 (数据目录/config.json)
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
