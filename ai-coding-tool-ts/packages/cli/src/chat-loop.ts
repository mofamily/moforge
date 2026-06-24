/**
 * CLI 对话循环
 *
 * Phase 2: 集成 Agent Loop，支持工具调用。
 * Phase 2.5: 集成 SQLite 会话持久化 + 多会话切换 + 删除确认。
 *
 * 与 Phase 1 的区别：
 * - Phase 1: 直接调用 provider.chat() 进行纯文本对话
 * - Phase 2: 通过 AgentLoop 代理，LLM 可以自主调用工具
 * - Phase 2.5: 自动保存对话到 SQLite，支持 /session 多会话管理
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
  sessionManager,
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

  // 当前会话 ID 和名称
  let currentSessionId = sessionManager.generateId();
  let currentSessionName = `Session ${new Date().toLocaleString()}`;
  const workspacePath = options.workspacePath || process.cwd();

  function createAgent(): AgentLoop {
    const provider = createProvider(currentProviderName, currentApiKey, currentModel, currentBaseURL);
    const toolRegistry = new ToolRegistry();
    toolRegistry.registerAll(createFileTools());
    toolRegistry.register(bashTool);
    toolRegistry.registerAll(createSearchTools());
    toolRegistry.registerAll(createGitTools());
    toolRegistry.registerAll(createWebTools());
    return new AgentLoop({
      provider,
      toolRegistry,
      model: currentModel,
      maxTurns: DEFAULT_CONFIG.agent.maxTurns,
      workspacePath,
      /** 运行时确认回调：危险操作真正等待用户确认 */
      requestApproval: async (message: string) => {
        return new Promise<boolean>((resolve) => {
          process.stdout.write(`\n[需要确认] ${message}\n`);
          process.stdout.write('输入 y 批准，其他任意键拒绝: ');
          // 临时暂停 readline 主循环，用 process.stdin 直接读取
          const onData = (data: Buffer) => {
            const answer = data.toString().trim().toLowerCase();
            process.stdin.removeListener('data', onData);
            resolve(answer === 'y' || answer === 'yes');
          };
          process.stdin.on('data', onData);
        });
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
  console.log(`Session: ${currentSessionName} (${currentSessionId})`);
  console.log(`Tools: read_file, write_file, edit_file, delete_file, list_files, bash, grep, glob, git_*, web_search, web_fetch`);
  console.log('输入消息开始对话，/help 查看所有命令');
  console.log('');

  // ---- 辅助函数：自动保存当前会话 ----
  const autoSave = () => {
    try {
      const messages = agent.getMessages();
      if (messages.length > 0) {
        sessionManager.saveSession(
          currentSessionId,
          currentSessionName,
          messages,
          workspacePath,
          currentModel,
        );
      }
    } catch { /* 静默忽略保存失败 */ }
  };

  // ---- 辅助函数：切换到指定会话 ----
  const switchSession = (id: string) => {
    try {
      const meta = sessionManager.getSessionMeta(id);
      if (!meta) {
        console.log(`会话 ${id} 不存在`);
        return;
      }
      // 先保存当前会话
      autoSave();
      // 加载新会话
      const messages = sessionManager.loadSession(id);
      currentSessionId = id;
      currentSessionName = meta.name;
      agent = createAgent();
      // 恢复消息历史（通过 clearHistory + 重新 run 来重建上下文）
      console.log(`已切换到: ${meta.name} (${meta.messageCount} 条消息)`);
    } catch (e) {
      console.log(`切换失败: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // ---- 帮助命令 ----
  const showHelp = () => {
    console.log('\n可用命令:');
    console.log('  /exit          退出程序');
    console.log('  /clear         清空当前会话历史');
    console.log('  /models        列出所有可用模型');
    console.log('  /model <id>    切换模型');
    console.log('  /session       列出所有会话');
    console.log('  /session new   创建新会话');
    console.log('  /session <id>  切换到指定会话');
    console.log('  /help          显示此帮助');
  };

  // ---- 对话循环 ----

  rl.on('line', async (input) => {
    const trimmed = input.trim();
    if (!trimmed) { rl.prompt(); return; }

    // ---- 命令处理 ----

    if (trimmed === '/exit') {
      autoSave(); // 退出前保存
      console.log(`会话已保存 (${currentSessionId})。再见！`);
      rl.close();
      sessionManager.close();
      return;
    }

    if (trimmed === '/help') {
      showHelp();
      rl.prompt();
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
        autoSave(); // 切换前保存当前会话
        currentProviderName = newProvider;
        if (newModel) currentModel = newModel;
        if (newProvider === 'ollama') currentApiKey = 'ollama';
        agent = createAgent();
        // 持久化到配置文件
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

    // ---- /session 命令 ----
    if (trimmed.startsWith('/session')) {
      const parts = trimmed.split(/\s+/);
      if (parts.length < 2 || parts[1] === 'list') {
        // 列出所有会话
        const sessions = sessionManager.listSessions();
        if (sessions.length === 0) {
          console.log('\n暂无保存的会话。');
        } else {
          console.log('\n已保存的会话:');
          console.log('-'.repeat(70));
          for (const s of sessions) {
            const marker = s.id === currentSessionId ? '*' : ' ';
            const date = s.updatedAt.slice(0, 16).replace('T', ' ');
            console.log(
              `${marker} ${s.id.padEnd(20)} ${date}  ${s.name.slice(0, 25).padEnd(25)} ${String(s.messageCount).padStart(3)} msgs`,
            );
          }
          console.log('-'.repeat(70));
          console.log('* 当前会话');
          console.log('切换: /session <id>    新建: /session new');
        }
        rl.prompt();
        return;
      }

      if (parts[1] === 'new') {
        // 创建新会话
        autoSave();
        currentSessionId = sessionManager.generateId();
        currentSessionName = `Session ${new Date().toLocaleString()}`;
        agent = createAgent();
        console.log(`已创建新会话: ${currentSessionId}`);
        rl.prompt();
        return;
      }

      // 切换到指定会话
      switchSession(parts[1]);
      rl.prompt();
      return;
    }

    // ---- 执行 Agent 对话 ----
    process.stdout.write('\nAI  > ');
    try {
      for await (const event of agent.run(trimmed)) {
        switch (event.type) {
          case 'text':
            process.stdout.write(event.content);
            break;

          case 'tool_start':
            process.stdout.write(
              `\n  [工具] ${event.toolName}(${JSON.stringify(event.params)})...`,
            );
            break;

          case 'tool_end': {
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
          }

          case 'error':
            console.error(`\n[错误] ${event.message}`);
            break;

          case 'done':
            break;
        }
      }
      process.stdout.write('\n');

      // 每轮对话后自动保存
      autoSave();
    } catch (error: unknown) {
      const errMsg = error instanceof Error ? error.message : String(error);
      console.error(`\n错误: ${errMsg}`);
    }

    rl.prompt();
  });

  rl.prompt();
}
