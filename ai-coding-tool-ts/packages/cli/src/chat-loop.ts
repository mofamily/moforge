/**
 * CLI 对话循环
 *
 * Phase 2: 集成 Agent Loop，支持工具调用。
 *
 * 与 Phase 1 的区别：
 * - Phase 1: 直接调用 provider.chat() 进行纯文本对话
 * - Phase 2: 通过 AgentLoop 代理，LLM 可以自主调用工具（读文件、搜索、执行命令等）
 */

import * as readline from 'readline';
import type { Message, LLMProvider } from '@ai-tool/core';
import {
  createProvider,
  listProviders,
  ToolRegistry,
  createFileTools,
  bashTool,
  createSearchTools,
  createGitTools,
  createWebTools,
  AgentLoop,
  DEFAULT_CONFIG,
  configStore,
} from '@ai-tool/core';
import type { LLMProviderName } from '@ai-tool/core';

export async function startChatLoop(options: {
  providerName: LLMProviderName;
  apiKey: string;
  model: string;
  customBaseURL?: string;
  workspacePath?: string;
}): Promise<void> {
  let currentProviderName = options.providerName;
  let currentModel = options.model;
  let currentApiKey = options.apiKey;
  let currentBaseURL = options.customBaseURL;

  function createAgent(): AgentLoop {
    const provider = createProvider(currentProviderName, currentApiKey, currentModel, currentBaseURL);
    const toolRegistry = new ToolRegistry();
    toolRegistry.registerAll(createFileTools());
    toolRegistry.register(bashTool);
    toolRegistry.registerAll(createSearchTools());
    toolRegistry.registerAll(createGitTools());
    toolRegistry.registerAll(createWebTools());
    const workspacePath = options.workspacePath || process.cwd();
    return new AgentLoop({
      provider,
      toolRegistry,
      model: currentModel,
      maxTurns: DEFAULT_CONFIG.agent.maxTurns,
      workspacePath,
      requestApproval: async (message: string) => {
        console.log(`\n[需要确认] ${message}`);
        console.log('输入 y 批准，其他任意键拒绝: ');
        return true;
      },
    });
  }

  let agent = createAgent();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: '\nYou > ',
  });

  console.log('AI Coding Tool (TypeScript) - Phase 2 Agent 模式');
  console.log(`Provider: ${currentProviderName} | Model: ${currentModel}`);
  console.log(`Tools: read_file, write_file, edit_file, list_files, bash, grep, glob, git_status, git_diff, git_log, web_search, web_fetch`);
  console.log('输入消息开始对话，输入 /exit 退出，输入 /clear 清空历史');
  console.log('/model <name> 切换模型  /models 列出可用模型');
  console.log('');

  // ---- 对话循环 ----

  rl.on('line', async (input) => {
    const trimmed = input.trim();
    if (!trimmed) { rl.prompt(); return; }

    if (trimmed === '/exit') {
      console.log('再见！');
      rl.close();
      return;
    }

    if (trimmed === '/clear') {
      agent.clearHistory();
      console.log('对话历史已清空。');
      rl.prompt();
      return;
    }

    if (trimmed === '/models') {
      const providers = listProviders();
      console.log('\n可用模型列表:');
      console.log('-'.repeat(60));
      for (const p of providers) {
        const isCurrent = p.id === currentProviderName;
        const marker = isCurrent ? ' *' : '  ';
        console.log(`${marker} ${p.id.padEnd(12)} ${p.name.padEnd(20)} ${p.defaultModel}`);
      }
      console.log('-'.repeat(60));
      console.log('* 表示当前使用的模型');
      console.log('切换模型: /model <标识> [模型名]');
      rl.prompt();
      return;
    }

    if (trimmed.startsWith('/model')) {
      const parts = trimmed.split(/\s+/);
      if (parts.length < 2) {
        console.log('用法: /model <标识> [模型名]');
        console.log('示例: /model ollama qwen2.5:7b');
        console.log('使用 /models 查看所有可用模型标识');
        rl.prompt();
        return;
      }
      const newProvider = parts[1] as LLMProviderName;
      const newModel = parts[2];
      try {
        currentProviderName = newProvider;
        if (newModel) currentModel = newModel;
        if (newProvider === 'ollama') currentApiKey = 'ollama';
        agent = createAgent();
        // 持久化到配置文件，下次启动自动加载
        try {
          const cfg = await configStore.load();
          cfg.activeProvider = newProvider;
          cfg.providers[newProvider] = {
            ...cfg.providers[newProvider],
            model: currentModel,
            apiKey: currentApiKey,
          };
          await configStore.save(cfg);
        } catch { /* 配置持久化失败不影响切换 */ }
        console.log(`已切换到: ${newProvider} / ${currentModel} (已保存)`);
      } catch (e) {
        console.log(`切换失败: ${e instanceof Error ? e.message : String(e)}`);
      }
      rl.prompt();
      return;
    }

    // 执行 Agent 对话（带工具调用）
    process.stdout.write('\nAI  > ');
    try {
      for await (const event of agent.run(trimmed)) {
        switch (event.type) {
          case 'text':
            // 流式输出文本
            process.stdout.write(event.content);
            break;

          case 'tool_start':
            // 展示工具调用开始
            process.stdout.write(
              `\n  [工具] ${event.toolName}(${JSON.stringify(event.params)})...`,
            );
            break;

          case 'tool_end':
            // 展示工具调用结果（简短版）
            const resultPreview =
              event.result.output.length > 200
                ? event.result.output.substring(0, 200) + '...'
                : event.result.output;
            process.stdout.write(
              event.result.success
                ? `\n  [完成] ${resultPreview.split('\n')[0]}`
                : `\n  [失败] ${event.result.error}`,
            );
            process.stdout.write('\n\nAI  > ');
            break;

          case 'error':
            console.error(`\n[错误] ${event.message}`);
            break;

          case 'done':
            break;
        }
      }
      process.stdout.write('\n');
    } catch (error: unknown) {
      const errMsg = error instanceof Error ? error.message : String(error);
      console.error(`\n错误: ${errMsg}`);
    }

    rl.prompt();
  });

  rl.prompt();
}
