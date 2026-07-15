/**
 * Agent 核心循环（Agent Loop）
 *
 * 这是 AI 编程工具的大脑，实现 ReAct 模式：
 * 思考（Reasoning）→ 行动（Acting）→ 观察（Observing）→ 循环
 *
 * 工作流程示例：
 *
 *   用户: "帮我创建一个登录接口"
 *   ──────────────────────────────────
 *   Round 1: LLM 决定先看项目结构
 *     → tool: list_files(path=".")
 *     → result: [src/, pom.xml, ...]
 *   Round 2: LLM 看到是 Spring Boot 项目，创建 Controller
 *     → tool: write_file(path="...", content="...")
 *     → result: 文件已创建
 *   Round 3: LLM 认为任务完成
 *     → 返回文本: "已创建 LoginController.java"
 *   ──────────────────────────────────
 *   循环结束
 *
 * 安全机制：
 * - 最大轮次限制（maxTurns）防止无限循环
 * - 每个工具执行有独立的错误处理
 * - 工具失败时错误信息反馈给 LLM，LLM 可以重试
 * - Token 自动裁剪：超出上下文窗口时智能裁剪历史消息
 */

import type {
  Message,
  ContentBlock,
  LLMProvider,
  AgentState,
  AgentEvent,
  ToolRegistry,
  ToolCall,
  ExecutionPlan,
  PlanStep,
  ToolCallRecord,
} from '../index';
import { buildSystemPrompt, DEFAULT_CONFIG } from '../config/default-config';
import { ProjectContextManager, type AitoolrcConfig } from '../context/project-context';
import { logOperation, addAllowedCommand, addAllowedPath } from '../security/security-manager';
import { McpManager } from '../mcp/mcp-manager';
import type { RagService } from '../rag/rag-service';
import type { ContextComposer } from '../context/context-composer';
import type { PostProcessor } from '../context/post-processor';

const DEFAULT_MAX_CONTEXT_TOKENS = 8192;

export interface AgentLoopConfig {
  /** LLM 提供方（实现 chat / countTokens / supportsFunctionCalling） */
  provider: LLMProvider;
  /** 工具注册表，存放内置工具与运行期动态注册的 MCP/RAG 工具 */
  toolRegistry: ToolRegistry;
  /** 使用的模型标识（如 claude-sonnet-4 / qwen-plus） */
  model: string;
  /** 单次 run() 的最大推理轮次，防止 ReAct 无限循环（默认 30） */
  maxTurns?: number;
  /** 上下文窗口上限（token），超出时触发历史裁剪（默认 8192） */
  maxContextTokens?: number;
  /** 单个工具执行的最长耗时（毫秒），超时按失败处理 */
  toolTimeout?: number;
  /** 工具执行的工作区根目录，用于安全路径校验 */
  workspacePath?: string;
  /** 危险/需审批工具执行前的回调，返回 false 则中止该工具 */
  requestApproval?: (message: string) => Promise<boolean>;
  /** 可选 RAG 服务，用于会话记忆检索与索引 */
  ragService?: RagService;
  /** 会话 ID，用于记忆检索与持久化（默认 'default'） */
  sessionId?: string;
  /** 可选上下文编排器，注入分层记忆（key facts / threads） */
  contextComposer?: ContextComposer;
  /** 可选后置处理器，在轮次完成后做摘要/压缩等后台处理 */
  postProcessor?: PostProcessor;
}

export class AgentLoop {
  /** LLM 提供方实例 */
  private provider: LLMProvider;
  /** 工具注册表实例 */
  private toolRegistry: ToolRegistry;
  /** 当前使用的模型标识 */
  private model: string;
  /** 最大推理轮次（来自 config 或默认 30） */
  private maxTurns: number;
  /** 上下文 token 上限 */
  private maxContextTokens: number;
  /** 工具执行超时（毫秒） */
  private toolTimeout: number;
  /** 工作区根目录 */
  private workspacePath: string;
  /** 工具审批回调（可选） */
  private requestApproval?: (message: string) => Promise<boolean>;
  /** 当前完整对话消息（含 system / user / assistant / tool） */
  private messages: Message[] = [];
  /** 运行状态（轮次计数、最大轮次、status） */
  private state: AgentState = { turns: 0, maxTurns: 30, status: 'idle' };
  /** 从 .aitoolrc 解析出的行为规则文本 */
  private projectRules: string | null = null;
  /** .aitoolrc 完整配置（allowedCommands/allowedPaths/behavior 等） */
  private aitoolrc: AitoolrcConfig | null = null;
  /** 项目上下文管理器（探测项目类型、加载 .aitoolrc） */
  private projectContext: ProjectContextManager;
  /** MCP 管理器（懒加载，首次 run 时连接已配置服务器） */
  private mcpManager: McpManager | null = null;
  /** RAG 服务（可选，用于记忆注入与索引） */
  private ragService: RagService | null = null;
  /** 会话 ID */
  private sessionId: string = 'default';
  /** 最近一次用户输入文本，用于手动指令检测与记忆索引 */
  private lastUserMessage: string = '';
  /** 上下文编排器（可选） */
  private contextComposer: ContextComposer | null = null;
  /** 后置处理器（可选） */
  private postProcessor: PostProcessor | null = null;
  /** 已执行轮次计数（用于会话恢复与记忆检索 key） */
  private turnCounter: number = 0;
  /** 会话恢复时预加载的历史消息，首次 run 注入后清空 */
  private historyMessages: Message[] = [];

  /**
   * 过滤 LLM 输出中可能泄密凭据的文本。
   *
   * 为什么：LLM 可能把 .env 等文件内容回显给用户，包含 sk- / Bearer / GitHub / JWT 等敏感串，
   * 通过正则将其替换为 [REDACTED]，避免凭据在 UI 流式中泄露。
   */
  private filterCredentials(text: string): string {
    return text
      .replace(/sk-[a-zA-Z0-9]{20,}/g, '[API_KEY_REDACTED]')
      .replace(/sk-ant-[a-zA-Z0-9]{20,}/g, '[API_KEY_REDACTED]')
      .replace(/Bearer\s+[a-zA-Z0-9\-_\.]{20,}/gi, 'Bearer [TOKEN_REDACTED]')
      .replace(/ghp_[a-zA-Z0-9]{20,}/g, '[GITHUB_TOKEN_REDACTED]')
      .replace(/glpat-[a-zA-Z0-9\-_]{20,}/g, '[GITLAB_TOKEN_REDACTED]')
      .replace(/eyJ[a-zA-Z0-9\-_]{30,}\.eyJ[a-zA-Z0-9\-_]{20,}\.[a-zA-Z0-9\-_]{10,}/g, '[JWT_REDACTED]');
  }

  constructor(config: AgentLoopConfig) {
    this.provider = config.provider;
    this.toolRegistry = config.toolRegistry;
    this.model = config.model;
    this.maxTurns = config.maxTurns || 30;
    this.maxContextTokens = config.maxContextTokens || DEFAULT_MAX_CONTEXT_TOKENS;
    this.toolTimeout = config.toolTimeout || DEFAULT_CONFIG.agent.toolTimeout;
    this.workspacePath = config.workspacePath || process.cwd();
    this.requestApproval = config.requestApproval;
    this.state.maxTurns = this.maxTurns;
    this.projectContext = new ProjectContextManager(this.workspacePath);
    this.ragService = config.ragService || null;
    this.sessionId = config.sessionId || 'default';
    this.contextComposer = config.contextComposer || null;
    this.postProcessor = config.postProcessor || null;
  }

  /**
   * 加载历史对话消息到内部上下文（用于会话恢复）
   * 消息将在首次 run() 初始化 system prompt 后注入
   */
  loadHistory(messages: Message[]): void {
    this.historyMessages = messages.filter((m) => m.role !== 'system');
    this.turnCounter = Math.floor(this.historyMessages.length / 2);
  }

  /**
   * 智能裁剪消息历史，确保不超出 token 限制。
   *
   * 裁剪策略：
   * 1. 始终保留 System Prompt
   * 2. 从最新往旧保留消息，直到接近 token 上限
   * 3. 保留至少最近 3 轮对话（每轮 = user + assistant + tool results）
   */
  private async trimMessages(): Promise<void> {
    const systemMsg = this.messages.find((m) => m.role === 'system');
    let currentTokens = systemMsg
      ? await this.provider.countTokens([systemMsg], this.model)
      : 0;
    const keep: Message[] = systemMsg ? [systemMsg] : [];

    // 从后往前扫描，保留最近的消息
    const nonSystem = this.messages.filter((m) => m.role !== 'system');
    const reversed: Message[] = [];

    for (let i = nonSystem.length - 1; i >= 0; i--) {
      const msg = nonSystem[i];
      const estimated = await this.provider.countTokens([msg], this.model);
      if (currentTokens + estimated > this.maxContextTokens * 0.85) {
        break; // 留 15% 给 LLM 输出
      }
      reversed.push(msg);
      currentTokens += estimated;
    }

    // 恢复正序
    for (let i = reversed.length - 1; i >= 0; i--) {
      keep.push(reversed[i]);
    }

    this.messages = keep;
  }

  /**
   * 错误重试：遇到 rate limit 或临时错误时自动重试。
   */
  private async *retryChat(
    messages: Message[],
    tools?: ReturnType<ToolRegistry['getDefinitions']>,
    maxRetries = 3,
  ): AsyncGenerator<{ content: string; toolCalls: ToolCall[]; finishReason: string | null }> {
    let lastError: unknown;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        let fullContent = '';
        let finalToolCalls: ToolCall[] = [];
        let finishReason: string | null = null;

        for await (const chunk of this.provider.chat(messages, {
          model: this.model,
          tools,
        })) {
          if (chunk.content) {
            fullContent += chunk.content;
            yield { content: chunk.content, toolCalls: [], finishReason: null };
          }
          if (chunk.toolCalls && chunk.toolCalls.length > 0) {
            finalToolCalls = chunk.toolCalls;
          }
          if (chunk.finishReason === 'tool_calls') { finishReason = 'tool_calls'; break; }
          if (chunk.finishReason === 'stop') { finishReason = 'stop'; break; }
        }
        yield { content: '', toolCalls: finalToolCalls, finishReason };
        return;
      } catch (error: unknown) {
        lastError = error;
        const errMsg = error instanceof Error ? error.message : String(error);
        const isRetryable =
          errMsg.includes('429') ||
          errMsg.includes('rate') ||
          errMsg.includes('timeout') ||
          errMsg.includes('5') || // 5xx server errors
          errMsg.includes('ECONNRESET') ||
          errMsg.includes('ETIMEDOUT');

        if (!isRetryable || attempt >= maxRetries - 1) {
          throw error;
        }

        // 指数退避: 1s, 2s, 4s
        const delay = Math.pow(2, attempt) * 1000;
        yield { content: `\n[重试 ${attempt + 1}/${maxRetries - 1}，等待 ${delay / 1000}s...]`, toolCalls: [], finishReason: null };
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    throw lastError;
  }

  /**
   * 执行 Agent 对话（ReAct 主循环）。
   *
   * 每轮流程：think（调 LLM 流式输出）→ tool（有 tool_calls 则逐个执行并回填结果）→ feedback（把结果作为下一轮输入），
   * 直到 LLM 返回纯文本或达到 maxTurns。首次调用会初始化 system prompt、注入项目规则、连接 MCP、检索会话记忆。
   *
   * @param userMessage 用户输入，可为纯文本或内容块数组（含图片）
   * @yields AgentEvent（text / tool_start / tool_end / done / error / context_info 等），供 CLI/Desktop UI 订阅
   */
  async *run(userMessage: string | ContentBlock[]): AsyncGenerator<AgentEvent> {
    // 首次调用时初始化 system prompt + 项目规则 + 安全配置
    if (this.messages.length === 0) {
      if (this.projectRules === null) {
        try {
          this.aitoolrc = await this.projectContext.loadAitoolrc();
          this.projectRules = this.aitoolrc?.behavior || null;
        } catch { }
      }
      // 安全规则自定义：从 .aitoolrc 注入额外允许的命令和路径
      if (this.aitoolrc) {
        if (this.aitoolrc.allowedCommands) {
          for (const cmd of this.aitoolrc.allowedCommands) {
            addAllowedCommand(cmd);
          }
        }
        if (this.aitoolrc.allowedPaths) {
          for (const p of this.aitoolrc.allowedPaths) {
            addAllowedPath(p);
          }
        }
      }

      // MCP 服务器发现与工具注册
      if (!this.mcpManager) {
        this.mcpManager = new McpManager();
        try {
          const configs = this.mcpManager.loadServerConfigs(this.workspacePath);
          if (configs.size > 0) {
            const connected = await this.mcpManager.connectAll(configs);
            if (connected.length > 0) {
              const proxyTools = await this.mcpManager.getProxyToolDefs();
              for (const tool of proxyTools) {
                this.toolRegistry.register(tool);
              }
            }
          }
        } catch { /* MCP init failure is non-fatal */ }
      }

      // RAG 工具注册
      if (this.ragService) {
        const { createRagTool, createRagIndexTool } = await import('../tools/rag-tool');
        try {
          this.toolRegistry.register(createRagTool(this.ragService));
          this.toolRegistry.register(createRagIndexTool(this.ragService));
        } catch { /* rag tool already registered */ }
      }

      await this.projectContext.detectProject();
      const rules = this.projectRules || undefined;
      this.messages.push({ role: 'system', content: buildSystemPrompt(rules, this.model, this.workspacePath) });

      // 注入历史对话上下文（如果通过 loadHistory 预加载了）
      if (this.historyMessages.length > 0) {
        for (const m of this.historyMessages) {
          this.messages.push(m);
        }
        this.historyMessages = [];
      }
    }

    const userText = typeof userMessage === 'string' ? userMessage : userMessage.find((b) => b.type === 'text')?.text || '';
    this.lastUserMessage = userText;

    // 会话记忆检索：在首次对话时注入相关历史轮次
    this.turnCounter++;

    let activeMessages: Message[];

    if (this.contextComposer) {
      try {
        this.messages.push({ role: 'user', content: userMessage });
        const assembly = await this.contextComposer.compose(
          this.sessionId,
          userText,
          // compose() 会自行把 currentMessage 作为 currentSection 追加到末尾，
          // 因此这里传入的 recentMessages 必须排除「当前这条用户消息」，
          // 否则当前问题会在组装结果里出现两次（既在近期段落又在 currentSection）。
          this.messages.slice(0, -1),
          this.turnCounter
        );
        activeMessages = assembly.messages;
        yield {
          type: 'context_info',
          metadata: assembly.metadata,
        } as AgentEvent;
      } catch {
        this.messages.push({ role: 'user' as const, content: userMessage });
        activeMessages = [...this.messages];
      }
    } else if (this.ragService && this.messages.length === 1) {
      try {
        const memResults = await this.ragService.searchConversation(
          this.sessionId,
          userText,
          3,
        );
        if (memResults.length > 0) {
          const memContext = memResults
            .map((m) => `[Memory turn=${m.turnId}] ${m.summary}`)
            .join('\n');
          this.messages.push({
            role: 'user',
            content: `[Previous conversation context]\n${memContext}`,
          });
        }
      } catch { /* memory retrieval failure is non-fatal */ }

      this.messages.push({ role: 'user', content: userMessage });
      activeMessages = this.messages;
    } else {
      this.messages.push({ role: 'user', content: userMessage });
      activeMessages = this.messages;
    }

    // ---- 主循环 ----
    for (let turn = 0; turn < this.maxTurns; turn++) {
      this.state = { ...this.state, turns: turn + 1, status: 'thinking' };

      // Token 检查与裁剪：超出限制时保留最新消息
      const estimated = await this.provider.countTokens(activeMessages, this.model);
      if (estimated > this.maxContextTokens * 0.85) {
        this.messages = activeMessages;
        await this.trimMessages();
        activeMessages = this.messages;
      }

      const tools = this.toolRegistry.getDefinitions();
      let fullContent = '';
      let finalToolCalls: ToolCall[] = [];

      try {
        for await (const chunk of this.retryChat(activeMessages, tools.length > 0 ? tools : undefined)) {
          if (chunk.content) {
            fullContent += chunk.content;
            yield { type: 'text', content: this.filterCredentials(chunk.content) };
          }
          if (chunk.toolCalls && chunk.toolCalls.length > 0) {
            finalToolCalls = chunk.toolCalls;
          }
          if (chunk.finishReason === 'tool_calls') break;
          if (chunk.finishReason === 'stop') break;
        }
      } catch (error: unknown) {
        const errMsg = error instanceof Error ? error.message : String(error);
        yield { type: 'error', message: `LLM 调用失败: ${errMsg}` };
        this.state = { ...this.state, status: 'error' };
        return;
      }

      // ---- 情况 1: 纯文本回复（无工具调用）----
      if (finalToolCalls.length === 0 && fullContent) {
        // 检测 Agent 是否在让用户手动操作文件
        const shouldRetryWithTools = detectManualInstruction(fullContent, this.lastUserMessage);
        if (shouldRetryWithTools) {
          this.messages.push({ role: 'assistant', content: fullContent });
          const followUp = '请直接使用 write_file/edit_file 工具来执行上述操作，不要告诉我手动去做。请立即使用工具完成。';
          this.messages.push({ role: 'user', content: followUp });
          activeMessages = this.messages;
          continue;
        }

        this.messages.push({ role: 'assistant', content: fullContent });
        if (this.contextComposer) {
          activeMessages.push({ role: 'assistant', content: fullContent });
        }
        await this.indexTurnMemory(fullContent);
        // 后置处理：异步对完成的轮次做摘要/压缩，回收长上下文占用（不阻塞主流程）
        if (this.postProcessor) {
          const thread = (this.postProcessor as any).threadManager
            ?.getThreadForTurn?.(this.sessionId, this.turnCounter);
          if (thread) {
            this.postProcessor.process(
              this.sessionId,
              this.turnCounter,
              thread.id,
              this.lastUserMessage,
              fullContent,
              { provider: this.provider }
            ).catch(() => {});
          }
        }
        yield { type: 'done' };
        this.state = { ...this.state, status: 'done' };
        return;
      }

      // ---- 情况 2: 工具调用 ----
      if (finalToolCalls.length > 0) {
        this.state = { ...this.state, status: 'acting' };

        // 将 LLM 的 tool_calls 消息加入历史
        this.messages.push({
          role: 'assistant',
          content: fullContent || '',
          tool_calls: finalToolCalls,
        });
        if (this.contextComposer) {
          activeMessages.push({
            role: 'assistant',
            content: fullContent || '',
            tool_calls: finalToolCalls,
          });
        }

        // 逐个执行工具
        for (const tc of finalToolCalls) {
          const toolName = tc.function.name;
          let params: Record<string, unknown>;
          try {
            params = JSON.parse(tc.function.arguments);
          } catch {
            params = {};
          }

          const tool = this.toolRegistry.get(toolName);
          const riskLevel = tool?.riskLevel || 'safe';
          const requiresApproval = tool?.requiresApproval || false;

          yield { type: 'tool_start', toolCallId: tc.id, toolName, params, riskLevel, requiresApproval };

          // 工具执行超时保护
          const timeoutMs = this.toolTimeout;
          try {
            const result = await Promise.race([
              this.toolRegistry.execute(toolName, params, {
                workspacePath: this.workspacePath,
                sessionId: this.sessionId,
                requestApproval: this.requestApproval || (async () => true),
              }),
              new Promise<never>((_, reject) =>
                setTimeout(
                  () => reject(new Error(`工具 ${toolName} 执行超时 (${timeoutMs / 1000}s)`)),
                  timeoutMs,
                ),
              ),
            ]);

            yield { type: 'tool_end', toolCallId: tc.id, toolName, result };

            // 记录操作日志
            logOperation({
              timestamp: new Date().toISOString(),
              tool: toolName,
              params: JSON.stringify(params),
              success: result.success,
              outputPreview: result.output || result.error || '',
            }).catch(() => {});

            this.messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: result.success
                ? result.output
                : `错误: ${result.error}`,
            });
            if (this.contextComposer) {
              activeMessages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: result.success
                  ? result.output
                  : `错误: ${result.error}`,
              });
            }
          } catch (timeoutErr: unknown) {
            const timeoutMsg =
              timeoutErr instanceof Error ? timeoutErr.message : String(timeoutErr);
            const timeoutResult = {
              success: false,
              output: '',
              error: timeoutMsg,
            };
            yield { type: 'tool_end', toolCallId: tc.id, toolName, result: timeoutResult };

            logOperation({
              timestamp: new Date().toISOString(),
              tool: toolName,
              params: JSON.stringify(params),
              success: false,
              outputPreview: timeoutMsg,
            }).catch(() => {});

            this.messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: `错误: ${timeoutMsg}`,
            });
            if (this.contextComposer) {
              activeMessages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: `错误: ${timeoutMsg}`,
              });
            }
          }
        }

        // 工具执行完毕，继续下一轮循环
        // LLM 会看到工具结果并决定下一步
        continue;
      }

      // ---- 情况 3: 空回复（异常情况）----
      yield { type: 'done' };
      this.state = { ...this.state, status: 'done' };
      return;
    }

    // 达到最大轮次
    yield { type: 'text', content: this.filterCredentials('\n(已达到最大对话轮次，请重新描述您的问题)') };
    yield { type: 'done' };
    this.state = { ...this.state, status: 'done' };
  }

  private async indexTurnMemory(assistantContent: string): Promise<void> {
    if (!this.ragService || !this.lastUserMessage) return;
    try {
      const now = Date.now();
      const turns: import('../rag/rag-service').ConversationTurn[] = [
        {
          turnId: this.state.turns,
          role: 'user',
          content: this.lastUserMessage,
          timestamp: now - 1,
        },
        {
          turnId: this.state.turns,
          role: 'assistant',
          content: assistantContent.slice(0, 2000),
          timestamp: now,
        },
      ];
      await this.ragService.indexConversation(this.sessionId, turns);
    } catch { /* memory indexing failure is non-fatal */ }
  }

  /** 返回当前运行状态快照（轮次计数、最大轮次、status），供 UI 展示进度 */
  getState(): AgentState {
    return { ...this.state };
  }

  /**
   * 按计划逐步执行任务。
   * 每个步骤内运行独立的 ReAct 子循环，失败时重试+换方式。
   */
  async *executePlan(
    userMessage: string,
    plan: ExecutionPlan,
  ): AsyncGenerator<AgentEvent> {
    const maxStepTurns = 8;
    const maxRetries = 3;
    const maxAlternativeRetries = 1;
    const completedStepSummaries: Array<{ title: string; summary: string }> = [];

    // 1. 确保初始化
    if (this.messages.length === 0) {
      if (this.projectRules === null) {
        try {
          this.aitoolrc = await this.projectContext.loadAitoolrc();
          this.projectRules = this.aitoolrc?.behavior || null;
        } catch { }
      }
      if (this.aitoolrc) {
        if (this.aitoolrc.allowedCommands) {
          for (const cmd of this.aitoolrc.allowedCommands) addAllowedCommand(cmd);
        }
        if (this.aitoolrc.allowedPaths) {
          for (const p of this.aitoolrc.allowedPaths) addAllowedPath(p);
        }
      }
      if (!this.mcpManager) {
        this.mcpManager = new McpManager();
        try {
          const configs = this.mcpManager.loadServerConfigs(this.workspacePath);
          if (configs.size > 0) {
            const connected = await this.mcpManager.connectAll(configs);
            if (connected.length > 0) {
              const proxyTools = await this.mcpManager.getProxyToolDefs();
              for (const tool of proxyTools) this.toolRegistry.register(tool);
            }
          }
        } catch { }
      }
      if (this.ragService) {
        const { createRagTool, createRagIndexTool } = await import('../tools/rag-tool');
        try {
          this.toolRegistry.register(createRagTool(this.ragService));
          this.toolRegistry.register(createRagIndexTool(this.ragService));
        } catch { }
      }
      await this.projectContext.detectProject();
      const rules = this.projectRules || undefined;
      this.messages.push({ role: 'system', content: buildSystemPrompt(rules, this.model, this.workspacePath) });

      // 注入历史对话上下文
      if (this.historyMessages.length > 0) {
        for (const m of this.historyMessages) {
          this.messages.push(m);
        }
        this.historyMessages = [];
      }
    }

    this.lastUserMessage = userMessage;
    this.state = { ...this.state, turns: 1, status: 'thinking' };

    // Emit task_plan event with only UI-relevant fields
    yield {
      type: 'task_plan',
      planId: plan.id,
      steps: plan.steps.map(s => ({
        id: s.id, index: s.index,
        title: s.description, description: s.expectedOutcome,
        safety: s.safety, complexity: s.complexity,
        dependencies: s.dependencies,
        // P1-2 嵌套元数据：供前端按 depth/path 递归渲染折叠面板
        parentStepId: s.parentStepId ?? null,
        depth: s.depth ?? 0,
        path: s.path ?? '',
      })),
    };

    // 2. 逐步执行（支持依赖排序：未满足依赖的步骤移到队尾）
    let skippedInRow = 0;
    for (let i = 0; i < plan.steps.length; i++) {
      const step = plan.steps[i];

      if (step.dependencies?.length) {
        const completed = step.dependencies.filter(depId =>
          plan.steps.find(s => s.id === depId)?.status === 'completed'
        );
        // 依赖未全部完成：把该步骤移到队尾，先让前置步骤在本轮内完成，避免死等
        if (completed.length < step.dependencies.length) {
          plan.steps.push(plan.steps.splice(i, 1)[0]);
          i--;
          skippedInRow++;
          if (skippedInRow >= plan.steps.length) break;
          continue;
        }
      }
      skippedInRow = 0;

      yield {
        type: 'task_step', planId: plan.id, stepId: step.id, stepIndex: i,
        status: 'running',
      };

      let success = false;
      let lastError = '';

      // Phase 1: 同方式重试
      for (let attempt = 0; attempt < maxRetries && !success; attempt++) {
        const msgCountBefore = this.messages.length;
        try {
          const iter = this.runStepReAct(userMessage, step, i, plan.steps.length, maxStepTurns, false);
          let iterResult = await iter.next();
          while (!iterResult.done) {
            yield iterResult.value;
            iterResult = await iter.next();
          }
          success = true;
          step.status = 'completed';
          const runResult = iterResult.value as { summary: string; output: string };
          completedStepSummaries.push({ title: step.description, summary: runResult.summary });
          yield {
            type: 'task_step', planId: plan.id, stepId: step.id, stepIndex: i,
            status: 'completed',
            detail: attempt > 0 ? `第 ${attempt + 1} 次重试后成功` : undefined,
            result: runResult.summary,
          };
        } catch (err) {
          this.messages = this.messages.slice(0, msgCountBefore);
          lastError = err instanceof Error ? err.message : String(err);
          if (attempt < maxRetries - 1) {
            yield {
              type: 'task_step', planId: plan.id, stepId: step.id, stepIndex: i,
              status: 'running',
              detail: `第 ${attempt + 1} 次重试: ${lastError}`,
            };
          }
        }
      }

      // Phase 2: 换方式重试
      if (!success) {
        for (let altAttempt = 0; altAttempt < maxAlternativeRetries; altAttempt++) {
          const msgCountBefore = this.messages.length;
          try {
            const iter = this.runStepReAct(userMessage, step, i, plan.steps.length, maxStepTurns, true);
            let iterResult = await iter.next();
            while (!iterResult.done) {
              yield iterResult.value;
              iterResult = await iter.next();
            }
            success = true;
            step.status = 'completed';
            const runResult = iterResult.value as { summary: string; output: string };
            completedStepSummaries.push({ title: step.description, summary: runResult.summary });
            yield {
              type: 'task_step', planId: plan.id, stepId: step.id, stepIndex: i,
              status: 'completed',
              detail: '(换方式后成功)',
              result: runResult.summary,
            };
            break;
          } catch (err) {
            this.messages = this.messages.slice(0, msgCountBefore);
            lastError = err instanceof Error ? err.message : String(err);
          }
        }
      }

      // Phase 3: 彻底失败 — 标记剩余步骤为 skipped
      if (!success) {
        step.status = 'failed';
        yield {
          type: 'task_step', planId: plan.id, stepId: step.id, stepIndex: i,
          status: 'failed',
          detail: `步骤失败: ${lastError}\n\n已尝试 ${maxRetries} 次同方式重试 + ${maxAlternativeRetries} 次替代方式。`,
        };
        // #113 计划动态调整：步骤失败后，将尚未执行的剩余步骤作为「调整后计划」下发，
        // 前端据此合并刷新任务面板（plan_resplit 事件），让用户看到计划已根据实际执行情况重排。
        const remainingSteps = plan.steps.slice(i + 1);
        if (remainingSteps.length > 0) {
          yield {
            type: 'plan_resplit',
            planId: plan.id,
            reason: '步骤失败后已重新评估剩余步骤',
            steps: remainingSteps.map((s) => ({
              id: s.id,
              index: s.index,
              title: s.description,
              description: s.expectedOutcome,
              safety: s.safety,
              complexity: s.complexity,
              dependencies: s.dependencies,
              parentStepId: s.parentStepId ?? null,
              depth: s.depth ?? 0,
              path: s.path ?? '',
            })),
          };
        }
        yield {
          type: 'task_pause', planId: plan.id, stepId: step.id,
          reason: 'step_failed_exhausted', message: lastError,
        };
        for (let j = i + 1; j < plan.steps.length; j++) {
          const remaining = plan.steps[j];
          remaining.status = 'skipped';
          yield {
            type: 'task_step', planId: plan.id, stepId: remaining.id, stepIndex: j,
            status: 'skipped',
            detail: '前置步骤失败，跳过此步骤',
          };
        }
        this.state = { ...this.state, status: 'error' };
        yield { type: 'task_done', planId: plan.id, status: 'failed' };
        return;
      }
    }

    // 3. 全部完成
    yield {
      type: 'task_done',
      planId: plan.id,
      status: 'completed',
      summary: this.buildTaskCompletionSummary(userMessage, completedStepSummaries),
    };
    this.state = { ...this.state, status: 'done' };
  }

  /**
   * 汇总所有已完成步骤的摘要，生成面向用户的最终任务完成报告。
   *
   * 只取前 3 个关键结果，避免长列表刷屏；溢出部分提示在步骤面板查看。
   */
  private buildTaskCompletionSummary(
    userMessage: string,
    completedStepSummaries: Array<{ title: string; summary: string }>,
  ): string {
    const trimmedUserMessage = userMessage.trim().replace(/\s+/g, ' ');
    const goalLine = trimmedUserMessage ? `目标: ${trimmedUserMessage.slice(0, 80)}` : '目标: 已按计划完成本次任务';
    const keyResults = completedStepSummaries
      .map((step, index) => `- 结果 ${index + 1}: ${step.summary.trim() || step.title}`)
      .slice(0, 3)
      .join('\n');
    const extraCount = Math.max(completedStepSummaries.length - 3, 0);
    const extraLine = extraCount > 0 ? `\n- 其余 ${extraCount} 个步骤已完成并记录在步骤面板中` : '';

    return [
      '任务已按拆分计划执行完成。',
      goalLine,
      completedStepSummaries.length > 0 ? `\n关键结果:\n${keyResults}${extraLine}` : '',
      '\n你可以直接验证当前结果，若需要我可以继续处理后续调整。',
    ].filter(Boolean).join('\n');
  }

  /**
   * 执行单个步骤的 ReAct 子循环。
   * 共享 AgentLoop 的工具注册表、LLM provider、messages 历史。
   * 作为异步生成器逐块 yield AgentEvent，实现流式输出。
   */
  private async *runStepReAct(
    userMessage: string,
    step: PlanStep,
    stepIndex: number,
    totalSteps: number,
    maxTurns: number,
    useAlternative: boolean,
  ): AsyncGenerator<AgentEvent, { summary: string; output: string }> {
    const altHint = useAlternative
      ? '之前的方式未能完成此步骤。请使用完全不同的方法或工具来达成目标。'
      : '';
    const stepCtx = {
      role: 'system' as const,
      content: [
        `你正在执行任务步骤 ${stepIndex + 1}/${totalSteps}: "${step.description}"`,
        `预期成果: ${step.expectedOutcome || '完成此步骤'}`,
        `请专注完成此步骤，不要做与该步骤无关的操作。`,
        ``,
        `执行规范:`,
        `- 如果该步骤需要拆分为多个子任务，请使用 **步骤: 子任务描述** 格式标注每个子任务的开始（例如："**步骤: 查看项目结构**"）`,
        `- 每个子任务完成后，输出该子任务的简要结果`,
        `- 该步骤全部完成后，输出步骤完成摘要，格式为: "步骤 ${stepIndex + 1} 完成。摘要: ..."`,
        altHint,
      ].filter(Boolean).join('\n'),
    };

    this.messages.push(stepCtx);
    if (stepIndex === 0) {
      this.messages.push({ role: 'user', content: userMessage });
    } else {
      this.messages.push({
        role: 'user',
        content: `继续执行步骤 ${stepIndex + 1}: "${step.description}"。\n${step.expectedOutcome ? `目标: ${step.expectedOutcome}` : ''}`,
      });
    }

    let finalOutput = '';

    for (let turn = 0; turn < maxTurns; turn++) {
      const tools = this.toolRegistry.getDefinitions();
      let fullContent = '';
      let finalToolCalls: ToolCall[] = [];

      for await (const chunk of this.retryChat(this.messages, tools.length > 0 ? tools : undefined)) {
        if (chunk.content) {
          fullContent += chunk.content;
          yield { type: 'text', content: this.filterCredentials(chunk.content) };
        }
        if (chunk.toolCalls && chunk.toolCalls.length > 0) {
          finalToolCalls = chunk.toolCalls;
        }
      }

      if (finalToolCalls.length === 0) {
        if (!fullContent) {
          this.messages.push({ role: 'assistant', content: '无法继续，请检查步骤描述。' });
          continue;
        }

        const shouldRetryWithTools = detectManualInstruction(fullContent, this.lastUserMessage);
        if (shouldRetryWithTools) {
          this.messages.push({ role: 'assistant', content: fullContent });
          this.messages.push({
            role: 'user',
            content: '请直接使用 write_file/edit_file 工具完成当前步骤，不要停留在口头说明。请立即执行工具调用并产出结果。',
          });
          continue;
        }

        this.messages.push({ role: 'assistant', content: fullContent });
        finalOutput = fullContent;
        return {
          summary: this.filterCredentials(fullContent.slice(0, 200)),
          output: this.filterCredentials(fullContent),
        };
      }

      this.messages.push({
        role: 'assistant',
        content: fullContent || '',
        tool_calls: finalToolCalls,
      });

      for (const tc of finalToolCalls) {
        const toolName = tc.function.name;
        let params: Record<string, unknown>;
        try { params = JSON.parse(tc.function.arguments); } catch { params = {}; }

        const tool = this.toolRegistry.get(toolName);
        const safeLevel = tool?.riskLevel || 'safe';
        const needsApprove = tool?.requiresApproval || false;

        yield {
          type: 'tool_start',
          toolCallId: tc.id,
          toolName,
          params,
          riskLevel: safeLevel as AgentEvent extends { type: 'tool_start' } ? any : any,
          requiresApproval: needsApprove,
        } as any;

        const startTime = Date.now();
        let toolResult: { success: boolean; output: string; error?: string };
        try {
          toolResult = await Promise.race([
            this.toolRegistry.execute(toolName, params, {
              workspacePath: this.workspacePath,
              sessionId: this.sessionId,
              requestApproval: this.requestApproval || (async () => true),
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`工具 ${toolName} 超时`)), this.toolTimeout),
            ),
          ]);
        } catch (timeoutErr: unknown) {
          const msg = timeoutErr instanceof Error ? timeoutErr.message : String(timeoutErr);
          toolResult = { success: false, output: '', error: msg };
        }

        finalOutput = toolResult.output;

        this.messages.push({
          role: 'tool' as const,
          tool_call_id: tc.id,
          content: toolResult.success ? toolResult.output : `错误: ${toolResult.error}`,
        });

        yield {
          type: 'tool_end',
          toolCallId: tc.id,
          toolName,
          result: toolResult,
        } as any;
      }
    }

    return {
      summary: this.filterCredentials(finalOutput.slice(0, 200)) || `步骤 ${stepIndex + 1} 完成`,
      output: this.filterCredentials(finalOutput),
    };
  }

  clearHistory(): void {
    const systemMsg = this.messages.find((m) => m.role === 'system');
    this.messages = systemMsg ? [systemMsg] : [];
  }

  /** 获取当前会话的全部消息（不含 system prompt） */
  getMessages(): Message[] {
    return [...this.messages];
  }

  /** 获取 MCP 管理器（供 CLI 展示状态） */
  getMcpManager(): McpManager | null {
    return this.mcpManager;
  }
}

/**
 * 检测 LLM 回复是否在让用户手动操作文件。
 * 如果是，返回 true 触发 Agent 自动使用工具重试。
 */
function detectManualInstruction(content: string, userMessage: string | null): boolean {
  const manualPatterns = [
    /please\s+(create|write|edit|make|add|modify|update|delete|remove|change)\s+(a\s+|the\s+)?file/i,
    /you\s+(need\s+to|should|must|can|have\s+to)\s+(create|write|edit|make|add)/i,
    /create\s+(a\s+|the\s+)?file\s+(named|called)/i,
    /请\s*(你|您)?\s*(创建|编写|添加|修改|新建|删除|写入)\s*(一个|这个)?\s*文件/,
    /可以\s*(创建|编写|添加)\s*(一个|这个)?\s*文件/,
    /需要\s*(创建|编写|添加)\s*(一个|这个)?\s*文件/,
    /让\s*我\s*(创建|编写|添加|修改|新建|删除|写入)\s*.*文件/,
    /我来\s*(创建|编写|添加|修改|新建|删除|写入)\s*.*文件/,
    /下面是\s*(代码|文件)\s*[，,]\s*(请\s*)?(你|您)?/,
    /如下\s*(代码|文件|内容)[：:]/,
    /copy\s+(and\s+)?paste\s+the\s+(following|code|content)/i,
    /add\s+the\s+following\s+(code|content)\s+to/i,
  ];

  const matched = manualPatterns.some((p) => p.test(content));
  if (!matched) return false;

  const hasToolCall = /\b(write_file|edit_file|read_file)\b/i.test(content);
  if (hasToolCall) return false;

  const looksLikeRefusal = /(cannot|can't|unable\s+to|拒绝|无法|不能|我没有权限)/i.test(content);
  if (looksLikeRefusal) return false;

  return true;
}
