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
  ToolRegistry,
  createFileTools,
  bashTool,
  createSearchTools,
  AgentLoop,
  DEFAULT_CONFIG,
} from '@ai-tool/core';
import type { LLMProviderName } from '@ai-tool/core';

/**
 * 启动 Agent 模式的命令行对话循环
 *
 * @param options.providerName - LLM 服务商
 * @param options.apiKey       - API 密钥
 * @param options.model        - 模型名
 * @param options.workspacePath - 工作目录
 */
export async function startChatLoop(options: {
  providerName: LLMProviderName;
  apiKey: string;
  model: string;
  workspacePath?: string;
}): Promise<void> {
  // ---- 初始化 ----

  // 创建 LLM Provider
  const provider = createProvider(options.providerName, options.apiKey, options.model);

  // 创建工具注册表，注册所有 Phase 2 工具
  const toolRegistry = new ToolRegistry();
  toolRegistry.registerAll(createFileTools());      // read_file, write_file, edit_file, list_files
  toolRegistry.register(bashTool);                   // bash 命令执行
  toolRegistry.registerAll(createSearchTools());     // grep, glob

  // 创建 Agent Loop 实例
  const workspacePath = options.workspacePath || process.cwd();
  const agent = new AgentLoop({
    provider,
    toolRegistry,
    model: options.model,
    maxTurns: DEFAULT_CONFIG.agent.maxTurns,
    workspacePath,
    // 批准回调：在 CLI 中询问用户
    requestApproval: async (message: string) => {
      console.log(`\n[需要确认] ${message}`);
      console.log('输入 y 批准，其他任意键拒绝: ');
      // 简化版：目前 Phase 2 默认批准，Phase 3 将改为真正的交互式询问
      return true;
    },
  });

  // 创建 readline 接口
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: '\nYou > ',
  });

  console.log('AI Coding Tool (TypeScript) - Phase 2 Agent 模式');
  console.log(`Provider: ${options.providerName} | Model: ${options.model}`);
  console.log(`Tools: ${toolRegistry.listNames().join(', ')}`);
  console.log('输入消息开始对话，输入 /exit 退出，输入 /clear 清空历史');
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
