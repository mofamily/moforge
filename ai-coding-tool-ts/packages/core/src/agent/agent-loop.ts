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
 */

import type {
  Message,
  LLMProvider,
  AgentState,
  AgentEvent,
  ToolRegistry,
  ToolCall,
} from '../index';
import { buildSystemPrompt } from '../config/default-config';

export interface AgentLoopConfig {
  provider: LLMProvider;
  toolRegistry: ToolRegistry;
  model: string;
  maxTurns?: number;
  workspacePath?: string;
  requestApproval?: (message: string) => Promise<boolean>;
}

export class AgentLoop {
  private provider: LLMProvider;
  private toolRegistry: ToolRegistry;
  private model: string;
  private maxTurns: number;
  private workspacePath: string;
  private requestApproval?: (message: string) => Promise<boolean>;
  private messages: Message[] = [];
  private state: AgentState = { turns: 0, maxTurns: 30, status: 'idle' };

  constructor(config: AgentLoopConfig) {
    this.provider = config.provider;
    this.toolRegistry = config.toolRegistry;
    this.model = config.model;
    this.maxTurns = config.maxTurns || 30;
    this.workspacePath = config.workspacePath || process.cwd();
    this.requestApproval = config.requestApproval;
    this.state.maxTurns = this.maxTurns;
  }

  /**
   * 执行 Agent 对话
   *
   * 返回 AsyncGenerator，逐事件通知外部（供 CLI/Desktop UI 订阅）。
   */
  async *run(userMessage: string): AsyncGenerator<AgentEvent> {
    // 首次调用时加入 system prompt
    if (this.messages.length === 0) {
      this.messages.push({ role: 'system', content: buildSystemPrompt() });
    }

    this.messages.push({ role: 'user', content: userMessage });

    // ---- 主循环 ----
    for (let turn = 0; turn < this.maxTurns; turn++) {
      this.state = { ...this.state, turns: turn + 1, status: 'thinking' };

      const tools = this.toolRegistry.getDefinitions();
      let fullContent = '';
      let finalToolCalls: ToolCall[] = [];

      try {
        for await (const chunk of this.provider.chat(this.messages, {
          model: this.model,
          tools: tools.length > 0 ? tools : undefined,
        })) {
          // ---- 文本内容 ----
          if (chunk.content) {
            fullContent += chunk.content;
            yield { type: 'text', content: chunk.content };
          }

          // ---- 工具调用（Provider 已按 index 聚合后返回） ----
          // 使用最后一个非空 toolCalls（流结束时聚合最完整）
          if (chunk.toolCalls && chunk.toolCalls.length > 0) {
            finalToolCalls = chunk.toolCalls;
          }

          // ---- 流结束 ----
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
        this.messages.push({ role: 'assistant', content: fullContent });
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

        // 逐个执行工具
        for (const tc of finalToolCalls) {
          const toolName = tc.function.name;
          let params: Record<string, unknown>;
          try {
            params = JSON.parse(tc.function.arguments);
          } catch {
            params = {};
          }

          yield { type: 'tool_start', toolName, params };

          const result = await this.toolRegistry.execute(
            toolName,
            params,
            {
              workspacePath: this.workspacePath,
              sessionId: 'default',
              requestApproval: this.requestApproval || (async () => true),
            },
          );

          yield { type: 'tool_end', toolName, result };

          // 将工具执行结果加入对话历史
          this.messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: result.success
              ? result.output
              : `错误: ${result.error}`,
          });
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
    yield { type: 'text', content: '\n(已达到最大对话轮次，请重新描述您的问题)' };
    yield { type: 'done' };
    this.state = { ...this.state, status: 'done' };
  }

  getState(): AgentState {
    return { ...this.state };
  }

  clearHistory(): void {
    const systemMsg = this.messages.find((m) => m.role === 'system');
    this.messages = systemMsg ? [systemMsg] : [];
  }
}
