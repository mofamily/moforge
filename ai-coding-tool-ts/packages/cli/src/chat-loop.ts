/**
 * CLI 对话循环 (Phase 3)
 *
 * Phase 3 增强:
 * - Markdown 渲染 (代码块高亮、粗体)
 * - 命令历史持久化 (上下箭头浏览)
 * - Tab 自动补全 (/命令 + 文件路径)
 * - Ctrl+C 中断 Agent 运行
 * - 彩色工具调用展示
 *
 * 技术栈: Node.js readline + chalk
 */

import * as readline from 'readline';
import * as fs from 'fs';
import path from 'path';
import os from 'os';
import chalk from 'chalk';
import type { LLMProvider } from '@ai-tool/core';
import {
  createProvider,
  listProviders,
  ToolRegistry,
  createFileTools,
  bashTool,
  createSearchTools,
  createGitTools,
  createWebTools,
  createProcessTools,
  createProjectTools,
  createGitExtendedTools,
  createTaskTools,
  createAskUserTools,
  createEnvCheckTool,
  previewTool,
  AgentLoop,
  DEFAULT_CONFIG,
  configStore,
  getSessionManager,
  ProjectContextManager,
  McpManager,
  RagService,
  OpenAIEmbeddingProvider,
  LLM_PROVIDERS,
  IntentAnalyzer,
  TaskPlanner,
} from '@ai-tool/core';
import type { LLMProviderName, MofangrcConfig } from '@ai-tool/core';
import { dataPath } from "@ai-tool/core";

/** 历史文件路径 */
const HISTORY_FILE = dataPath('history');

/** 会话元数据 */
interface SessionState {
  id: string;
  name: string;
}

/** 已中断标记 */
let agentAborted = false;

// ---- 工具函数 ----

/** 加载历史记录 */
function loadHistory(): string[] {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      return fs.readFileSync(HISTORY_FILE, 'utf-8')
        .split('\n')
        .filter(Boolean)
        .slice(-500); // 保留最近 500 条
    }
  } catch { /* ignore */ }
  return [];
}

/** 保存历史记录 (去重追加) */
function saveHistory(lines: string[]): void {
  try {
    const dir = path.dirname(HISTORY_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(HISTORY_FILE, [...new Set(lines)].join('\n') + '\n', 'utf-8');
  } catch { /* ignore */ }
}

/** 简单的终端 Markdown 渲染 */
function renderMarkdown(text: string): string {
  let result = text;

  // 代码块: ```...```
  result = result.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const lines = code.trim().split('\n');
    const maxNum = String(lines.length).length;
    const numbered = lines
      .map((l: string, i: number) => {
        const num = String(i + 1).padStart(maxNum);
        return `  ${chalk.gray(num)} ${l}`;
      })
      .join('\n');
    const header = lang ? chalk.blue(`  [${lang}]`) : '';
    return `\n${header}\n${numbered}\n`;
  });

  // 行内代码: `...`
  result = result.replace(/`([^`]+)`/g, (_, code) => chalk.yellow(code));

  // 粗体: **...**
  result = result.replace(/\*\*(.+?)\*\*/g, (_, text) => chalk.bold(text));

  // 标题: ### ...
  result = result.replace(/^### (.+)$/gm, (_, text) => chalk.bold.underline(text));
  result = result.replace(/^## (.+)$/gm, (_, text) => chalk.bold.cyan(text));

  // 列表项: - ...
  result = result.replace(/^(\s*)- (.+)$/gm, (_, indent, text) => `  ${chalk.gray('•')} ${text}`);

  return result;
}

/** Tab 补全函数 */
function completer(line: string): [string[], string] {
  const commands = [
    '/help', '/exit', '/clear', '/models', '/model', '/session', '/rules', '/mcp',
  ];
  const hits = commands.filter((c) => c.startsWith(line));
  return [hits.length > 0 ? hits : commands, line];
}

// ---- 主函数 ----

/**
 * startChatLoop — CLI 交互主循环（REPL）。
 *
 * 职责：初始化 RAG（可选）、会话状态与工具齐全的 AgentLoop，配置 Ctrl+C 中断与 readline，
 * 随后进入「读行 → 命令解析 / 触发 Agent 运行 → 渲染流式事件」的循环。
 *
 * @param options.providerName  LLM 服务商
 * @param options.apiKey        API Key
 * @param options.model         模型名
 * @param options.customBaseURL 自定义 API 端点（覆盖预设）
 * @param options.workspacePath 工作区根目录（缺省为 cwd）
 * @param options.enableRag     是否启用 RAG 语义检索与会话记忆
 */
export async function startChatLoop(options: {
  providerName: LLMProviderName;
  apiKey: string;
  model: string;
  customBaseURL?: string;
  workspacePath?: string;
  enableRag?: boolean;
}): Promise<void> {
  let currentProviderName = options.providerName;
  let currentModel = options.model;
  let currentApiKey = options.apiKey;
  let currentBaseURL = options.customBaseURL;
  const workspacePath = options.workspacePath || process.cwd();

  // RAG 初始化
  let ragService: RagService | null = null;
  if (options.enableRag && currentApiKey) {
    try {
      const providerInfo = LLM_PROVIDERS[currentProviderName as keyof typeof LLM_PROVIDERS];
      const baseURL = currentBaseURL || (providerInfo ? providerInfo.baseURL : 'https://api.openai.com/v1');
      const embeddingProvider = new OpenAIEmbeddingProvider(
        baseURL, currentApiKey,
        undefined,
        currentProviderName,
      );
      ragService = new RagService({
        workspacePath,
        embeddingProvider,
      });
      await ragService.initialize();
      // 后台异步索引项目
      ragService.indexDirectory(workspacePath, {
        onProgress: (current, total, file) => {
          if (current === 1) console.log(chalk.gray(`RAG: 正在索引项目文件 (${total} 个)...`));
        },
      }).then((stats) => {
        console.log(chalk.gray(`RAG: 索引完成 (${stats.files} 文件, ${stats.chunks} chunks, ${stats.durationMs}ms)`));
      }).catch(() => {});
    } catch (e) {
      console.log(chalk.yellow('RAG 初始化失败，将跳过语义搜索功能'));
    }
  }

  // 会话状态
  const session: SessionState = {
    id: getSessionManager().generateId(),
    name: `Session ${new Date().toLocaleString()}`,
  };

  let history = loadHistory();

  /** 创建 Agent 实例 */
  // 为什么每次都重建：AgentLoop 持有独立的工具注册表与对话历史，
  // 新建会话 / 切换会话时重建可保证上下文互不污染，避免上一会话的消息与工具状态泄漏。
  function createAgent(): AgentLoop {
    const provider = createProvider(
      currentProviderName, currentApiKey, currentModel, currentBaseURL,
    );
    const toolRegistry = new ToolRegistry();
    toolRegistry.registerAll(createFileTools());
    toolRegistry.register(bashTool);
    toolRegistry.registerAll(createSearchTools());
    toolRegistry.registerAll(createGitTools());
    toolRegistry.registerAll(createWebTools());
    toolRegistry.registerAll(createProcessTools());
    toolRegistry.registerAll(createProjectTools());
    toolRegistry.registerAll(createGitExtendedTools());
    toolRegistry.registerAll(createTaskTools());
    // #33 用户交互：ask_user（执行中主动向用户提问，choice/input 中断）
    toolRegistry.registerAll(createAskUserTools());
    toolRegistry.registerAll(createEnvCheckTool());
    toolRegistry.register(previewTool);

    return new AgentLoop({
      provider,
      toolRegistry,
      model: currentModel,
      maxTurns: DEFAULT_CONFIG.agent.maxTurns,
      workspacePath,
      // #171：CLI 没有 interrupt 应答链路（不处理 interrupt 事件、也不调 resolveInterrupt），
      // 置 false 让授权卡退化为快速拒绝，避免每次都冻结到中断超时（默认 10 分钟）
      interruptCapable: false,
      requestApproval: async (message: string) => {
        return new Promise<boolean>((resolve) => {
          process.stdout.write(chalk.yellow(`\n[需要确认] ${message}\n`));
          process.stdout.write('输入 y 批准，其他任意键拒绝: ');
/**
 * stdin 数据回调：读取用户输入，y/yes 视为批准，移除监听并 resolve 确认 Promise。
 * @param data 标准输入缓冲区
 */
          const onData = (data: Buffer) => {
            const answer = data.toString().trim().toLowerCase();
            process.stdin.removeListener('data', onData);
            resolve(answer === 'y' || answer === 'yes');
          };
          process.stdin.on('data', onData);
        });
      },
      ragService: ragService || undefined,
      sessionId: session.id,
    });
  }

  let agent = createAgent();

  // ---- Ctrl+C 中断处理 ----
  // 为什么分两段：第一次只置 agentAborted=true 让正在运行的 Agent 安全停下（保存会话），
  // 3 秒内第二次才真正退出进程；避免误触直接丢失对话。
  let sigintCount = 0;
  process.on('SIGINT', () => {
    sigintCount++;
    if (sigintCount === 1) {
      agentAborted = true;
      process.stdout.write(chalk.yellow('\n[中断] 正在停止 Agent... 再按一次 Ctrl+C 退出\n'));
    } else {
      process.stdout.write(chalk.red('\n[退出]\n'));
      autoSave();
      getSessionManager().close();
      process.exit(0);
    }
    // 重置计数（3秒后）
    setTimeout(() => { sigintCount = 0; }, 3000);
  });

  // ---- readline 设置 ----
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    completer,
    historySize: 500,
    prompt: chalk.green('\nYou > '),
  });

  // 加载历史到 readline 的内部历史数组
  const rlHistory = (rl as unknown as { history: string[] }).history;
  if (rlHistory && Array.isArray(rlHistory)) {
    history.forEach((h) => rlHistory.push(h));
  }

  // ---- 打印欢迎信息 ----
  console.log(chalk.bold.blue('AI Coding Tool (TypeScript) - Phase 3 CLI'));
  console.log(chalk.gray(`Provider: ${currentProviderName} | Model: ${currentModel}`));
  console.log(chalk.gray(`Session: ${session.name} (${session.id})`));
  console.log(chalk.gray('输入消息开始对话，') + chalk.cyan('/help') + chalk.gray(' 查看命令'));
  if (!currentApiKey && currentProviderName !== 'ollama') {
    console.log(chalk.yellow('提示: 未配置 API Key，使用 /model 命令配置后即可对话'));
    console.log(chalk.gray('  示例: /model deepseek deepseek-chat sk-xxx'));
  }

  // MCP 状态
  const mcpServers = agent.getMcpManager()?.getConnectedServers();
  if (mcpServers && mcpServers.length > 0) {
    console.log(chalk.gray(`MCP: ${mcpServers.join(', ')} (${mcpServers.length} 服务器已连接)`));
  }
  console.log('');

  // ---- 辅助函数 ----
  const autoSave = () => {
    try {
      const messages = agent.getMessages();
      if (messages.length > 0) {
        getSessionManager().saveSession(session.id, session.name, messages, workspacePath, currentModel);
      }
    } catch { /* silent */ }
  };

/**
 * 打印 CLI 可用命令帮助列表（/exit /clear /models /session /mcp /help 等）。
 */
  const showHelp = () => {
    console.log(chalk.bold('\n可用命令:'));
    const cmds: [string, string][] = [
      ['/exit', '退出并保存会话'],
      ['/clear', '清空当前会话历史'],
      ['/models', '列出所有可用模型'],
      ['/model <id> [model] [key]', '切换模型，可选传入 API Key'],
      ['/session', '列出所有会话'],
      ['/session new', '创建新会话'],
      ['/session <id>', '切换到指定会话'],
      ['/rules', '显示当前项目 .mofangrc 规则'],
      ['/mcp', '列出 MCP 服务器连接状态'],
      ['/help', '显示此帮助'],
      ['Ctrl+C', '中断 Agent 运行'],
      ['Tab', '自动补全命令'],
    ];
    for (const [cmd, desc] of cmds) {
      console.log(`  ${chalk.cyan(cmd.padEnd(20))} ${chalk.gray(desc)}`);
    }
  };

/**
 * 打印所有可用 Provider/模型列表，并标记当前使用的模型。
 */
  const showModels = () => {
    const providers = listProviders();
    console.log(chalk.bold('\n可用模型列表:'));
    console.log(chalk.gray('-'.repeat(65)));
    for (const p of providers) {
      const isCurrent = p.id === currentProviderName;
      const marker = isCurrent ? chalk.green(' *') : '  ';
      console.log(`${marker} ${p.id.padEnd(14)} ${p.name.padEnd(22)} ${p.defaultModel}`);
    }
    console.log(chalk.gray('-'.repeat(65)));
    console.log(chalk.green('* ') + '当前使用的模型');
    console.log(`切换: ${chalk.cyan('/model <id> [model]')}`);
  };

/**
 * 切换到指定会话：先自动保存当前会话，再加载目标会话元数据并重建 Agent。
 * @param id 目标会话 ID
 */
  const switchSession = (id: string) => {
    try {
      const meta = getSessionManager().getSessionMeta(id);
      if (!meta) {
        console.log(chalk.red(`会话 ${id} 不存在`));
        return;
      }
      autoSave();
      session.id = id;
      session.name = meta.name;
      agent = createAgent();
      console.log(chalk.green(`已切换到: ${meta.name} (${meta.messageCount} 条消息)`));
    } catch (e) {
      console.log(chalk.red(`切换失败: ${e instanceof Error ? e.message : String(e)}`));
    }
  };

  // ---- 事件处理 ----
  async function handleAgentRun(input: string) {
    if (!currentApiKey && currentProviderName !== 'ollama') {
      console.log(chalk.yellow('\n未配置 API Key，无法发送消息。'));
      console.log(chalk.gray('请使用 /model 命令配置:'));
      console.log(chalk.gray('  /model <服务商> <模型> <API Key>'));
      console.log(chalk.gray('  示例: /model deepseek deepseek-chat sk-xxx'));
      console.log(chalk.gray('  或设置环境变量: export DEEPSEEK_API_KEY=sk-xxx'));
      return;
    }

    agentAborted = false;
    let fullResponse = '';

    process.stdout.write(chalk.bold('\nAI  > '));

    // Try plan-based execution
    // 为什么先做计划：把用户自由输入经 IntentAnalyzer + TaskPlanner 转成结构化步骤，
    // 可让 Agent 按规划执行并展示进度；规划失败则回退到普通 run() 直接对话。
    let plan: any = null;
    let useExecutePlan = false;
    try {
      const p = createProvider(currentProviderName, currentApiKey, currentModel, currentBaseURL);
      const analyzer = new IntentAnalyzer(p);
      const intent = await analyzer.analyze(input);
      const planner = new TaskPlanner(p);
      const rawPlan = await planner.plan(intent);
      if (rawPlan && rawPlan.steps && rawPlan.steps.length > 0) {
        plan = {
          id: rawPlan.id,
          totalComplexity: rawPlan.totalComplexity,
          estimatedDuration: rawPlan.estimatedDuration,
          steps: rawPlan.steps.map((s: any) => ({
            id: s.id,
            index: s.index,
            description: s.description,
            // #138c：planner 提示词已要求输出 expectedOutcome
            expectedOutcome: s.expectedOutcome || s.description,
            safety: (s.safety?.level === 'safe' ? 'safe' : s.safety?.level === 'danger' ? 'dangerous' : 'risky'),
            complexity: ((c: number) => c <= 3 ? 'simple' : c <= 7 ? 'moderate' : 'complex')(s.complexity ?? 3),
            dependencies: (s.dependencies || []).map((d: number) => `auto-dep-${d}`),
            status: 'pending',
          })),
        };
        useExecutePlan = true;
      }
    } catch { /* planning optional */ }

    try {
      const events = useExecutePlan
        ? agent.executePlan(input, plan)
        : agent.run(input);

      for await (const event of events) {
        if (agentAborted) break; // Ctrl+C 中断

        switch (event.type) {
          case 'text':
            fullResponse += event.content;
            process.stdout.write(event.content);
            break;

          case 'tool_start':
            process.stdout.write(
              chalk.blue(`\n  [工具] `) + chalk.cyan(event.toolName) +
              chalk.gray(`(${JSON.stringify(event.params)})`),
            );
            break;

          case 'tool_end': {
            const preview = event.result.output.length > 200
              ? event.result.output.substring(0, 200) + '...'
              : event.result.output;
            const status = event.result.success
              ? chalk.green('[完成]')
              : chalk.red('[失败]');
            process.stdout.write(
              `\n  ${status} ${chalk.gray(preview.split('\n')[0])}`,
            );
            process.stdout.write(chalk.bold('\n\nAI  > '));
            break;
          }

          case 'task_plan':
            process.stdout.write(
              chalk.cyan(`\n[任务计划] 共 ${event.steps.length} 个步骤:\n`),
            );
            for (const step of event.steps) {
              const icon = chalk.gray('  ○ ');
              const safety = step.safety
                ? chalk.gray(` [${step.safety}]`)
                : '';
              process.stdout.write(`${icon}${step.title}${safety}\n`);
            }
            process.stdout.write('\n');
            break;

          case 'task_step': {
            const icons: Record<string, string> = {
              running: chalk.yellow('  ⟳ '),
              completed: chalk.green('  ✓ '),
              failed: chalk.red('  ✗ '),
              skipped: chalk.gray('  → '),
            };
            const icon = icons[event.status] || chalk.gray('  ○ ');
            const label = event.status === 'running'
              ? '' : `${event.status}`;
            process.stdout.write(
              `${icon}步骤 ${event.stepIndex + 1}${label ? ` [${label}]` : ''}` +
              (event.detail ? ` ${chalk.gray(event.detail)}` : '') + '\n',
            );
            break;
          }

          case 'task_pause':
            process.stdout.write(
              chalk.yellow(`\n[暂停] ${event.reason}: ${event.message}\n`),
            );
            break;

          case 'task_done':
            process.stdout.write(chalk.green('\n[全部完成]\n'));
            break;

          case 'error':
            console.error(chalk.red(`\n[错误] ${event.message}`));
            break;

          case 'done':
            break;
        }
      }

      if (agentAborted) {
        process.stdout.write(chalk.yellow(' [已中断]'));
      }

      process.stdout.write('\n');
      autoSave();
    } catch (error: unknown) {
      const errMsg = error instanceof Error ? error.message : String(error);
      console.error(chalk.red(`\n错误: ${errMsg}`));
    }
  }

  // ---- 行处理 ----
  rl.on('line', async (input) => {
    const trimmed = input.trim();
    if (!trimmed) { rl.prompt(); return; }

    // 保存到历史
    history.push(trimmed);
    if (history.length > 500) history = history.slice(-500);
    saveHistory(history);

    // ---- 命令处理 ----
    if (trimmed === '/exit') {
      autoSave();
      console.log(chalk.green(`会话已保存 (${session.id})。再见！`));
      rl.close();
      getSessionManager().close();
      process.exit(0);
    }

    if (trimmed === '/help') { showHelp(); rl.prompt(); return; }
    if (trimmed === '/clear') { agent.clearHistory(); console.log(chalk.green('对话历史已清空。')); rl.prompt(); return; }
    if (trimmed === '/models') { showModels(); rl.prompt(); return; }

    if (trimmed.startsWith('/model')) {
      const parts = trimmed.split(/\s+/);
      if (parts.length < 2) {
        console.log(chalk.yellow('用法: /model <服务商> [模型名] [API Key]'));
        console.log(chalk.gray('示例: /model deepseek'));
        console.log(chalk.gray('      /model deepseek deepseek-chat'));
        console.log(chalk.gray('      /model deepseek deepseek-chat sk-xxx'));
        console.log(chalk.gray('      /model ollama qwen2.5:7b'));
        rl.prompt(); return;
      }
      try {
        autoSave();
        currentProviderName = parts[1] as LLMProviderName;
        if (parts[2] && !parts[2].startsWith('sk-') && !parts[2].startsWith('fp_') && !parts[2].startsWith('glm-') && parts[2].length < 50) {
          currentModel = parts[2];
        }
        if (parts[2] && (parts[2].startsWith('sk-') || parts[2].startsWith('fp_') || parts[2].length > 50)) {
          currentApiKey = parts[2];
        }
        if (parts[3]) currentApiKey = parts[3];
        if (parts[1] === 'ollama') currentApiKey = 'ollama';
        agent = createAgent();

        try {
          const cfg = await configStore.load();
          cfg.activeProvider = parts[1];
          cfg.providers[parts[1]] = {
            ...cfg.providers[parts[1]],
            model: currentModel,
            apiKey: currentApiKey,
          };
          await configStore.save(cfg);
        } catch { /* silent */ }
        console.log(chalk.green(`已切换到: ${parts[1]} / ${currentModel} (已保存)`));
      } catch (e) {
        console.log(chalk.red(`切换失败: ${e instanceof Error ? e.message : String(e)}`));
      }
      rl.prompt(); return;
    }

    if (trimmed.startsWith('/session')) {
      const parts = trimmed.split(/\s+/);
      if (parts.length < 2 || parts[1] === 'list') {
        const sessions = getSessionManager().listSessions();
        if (sessions.length === 0) {
          console.log(chalk.gray('\n暂无保存的会话。'));
        } else {
          console.log(chalk.bold('\n已保存的会话:'));
          console.log(chalk.gray('-'.repeat(75)));
          for (const s of sessions) {
            const marker = s.id === session.id ? chalk.green('*') : ' ';
            const date = s.updatedAt.slice(0, 16).replace('T', ' ');
            console.log(
              `${marker} ${s.id.padEnd(20)} ${chalk.gray(date)}  ${s.name.slice(0, 25).padEnd(25)} ${String(s.messageCount).padStart(3)} msgs`,
            );
          }
          console.log(chalk.gray('-'.repeat(75)));
          console.log(chalk.green('* ') + '当前会话');
          console.log(`切换: ${chalk.cyan('/session <id>')}    新建: ${chalk.cyan('/session new')}`);
        }
        rl.prompt(); return;
      }
      if (parts[1] === 'new') {
        autoSave();
        session.id = getSessionManager().generateId();
        session.name = `Session ${new Date().toLocaleString()}`;
        agent = createAgent();
        console.log(chalk.green(`已创建新会话: ${session.id}`));
        rl.prompt(); return;
      }
      switchSession(parts[1]);
      rl.prompt(); return;
    }

    if (trimmed === '/rules') {
      const ctx = new ProjectContextManager(workspacePath);
      try {
        const files = await ctx.listRuleFiles();
        console.log(chalk.bold('\n项目规则文件:'));
        for (const f of files) {
          const icon = f.exists ? chalk.green('[存在]') : chalk.gray('[不存在]');
          console.log(`  ${icon} ${chalk.cyan(f.fileName.padEnd(18))} ${chalk.gray(`(${f.size} bytes)`)}`);
        }
        const mofangrc = await ctx.loadMofangrc();
        if (mofangrc && mofangrc.behavior) {
          console.log(chalk.bold('\n行为规则 (注入 System Prompt):'));
          for (const line of mofangrc.behavior.split('\n')) {
            if (line.trim()) console.log(`  ${chalk.gray('|')} ${chalk.white(line.trim())}`);
          }
        }
        if (mofangrc?.allowedCommands?.length) {
          console.log(chalk.bold('\n额外允许的命令:'), chalk.white(mofangrc.allowedCommands.join(', ')));
        }
        if (mofangrc?.allowedPaths?.length) {
          console.log(chalk.bold('额外允许的路径:'), chalk.white(mofangrc.allowedPaths.join(', ')));
        }
        if (mofangrc?.model) {
          console.log(chalk.bold('项目指定模型:'), chalk.white(mofangrc.model));
        }
        if (!mofangrc || (!mofangrc.behavior && !mofangrc.allowedCommands?.length && !mofangrc.allowedPaths?.length && !mofangrc.model)) {
          console.log(chalk.gray('\n(未检测到 .mofangrc 配置，或规则为空)'));
          console.log(chalk.gray('在项目根目录创建 .mofangrc 文件即可自定义 AI 规则。'));
        }
      } catch (e) {
        console.log(chalk.red(`读取规则失败: ${e instanceof Error ? e.message : String(e)}`));
      }
      rl.prompt(); return;
    }

    if (trimmed === '/mcp') {
      const mcp = agent.getMcpManager();
      if (!mcp) {
        console.log(chalk.gray('MCP 未初始化。'));
      } else {
        const servers = mcp.getConnectedServers();
        if (servers.length === 0) {
          console.log(chalk.gray('\n无已连接的 MCP 服务器。'));
          console.log(chalk.gray('在 .mofangrc 或 config.json 中配置 mcp_servers 字段即可启用。'));
        } else {
          console.log(chalk.bold('\n已连接的 MCP 服务器:'));
          for (const name of servers) {
            console.log(`  ${chalk.green('[OK]')} ${chalk.cyan(name)}`);
          }
        }
      }
      rl.prompt(); return;
    }

    // ---- Agent 对话 ----
    await handleAgentRun(trimmed);
    rl.prompt();
  });

  rl.prompt();
}
