/**
 * AgentBridge - 浏览器后端与 Agent Core 的桥接层
 *
 * 管理 AgentLoop 实例生命周期，将 Agent 事件通过回调转发给 WebSocket 层。
 * 每个 WebSocket 连接对应一个独立的 AgentBridge 实例。
 */

import {
  AgentLoop,
  type AgentLoopConfig,
  type AgentEvent,
  type LLMProviderName,
  ToolRegistry,
  createProvider,
} from "@ai-tool/core";

export interface BridgeConfig {
  provider: string;
  apiKey: string;
  baseURL: string;
  model: string;
  maxTurns?: number;
  toolTimeout?: number;
  workspacePath?: string;
}

export type EventCallback = (event: AgentEvent) => void;

export class AgentBridge {
  private agentLoop: AgentLoop | null = null;
  private toolRegistry: ToolRegistry;
  private cancelled = false;
  private workspacePath: string;
  private pendingApproval: {
    resolve: (approved: boolean) => void;
    toolName: string;
  } | null = null;

  constructor(workspacePath?: string) {
    this.workspacePath = workspacePath || process.cwd();
    this.toolRegistry = new ToolRegistry();
  }

  /** Called by WS handler when client responds to a tool approval request */
  resolveApproval(approved: boolean): boolean {
    if (!this.pendingApproval) return false;
    this.pendingApproval.resolve(approved);
    this.pendingApproval = null;
    return true;
  }

  async run(
    userMessage: string,
    config: BridgeConfig,
    onEvent: EventCallback
  ): Promise<void> {
    this.cancelled = false;

    const provider = createProvider(
      config.provider as LLMProviderName,
      config.apiKey,
      config.model,
      config.baseURL
    );

    const wsOnEvent = onEvent;

    const agentConfig: AgentLoopConfig = {
      provider,
      toolRegistry: this.toolRegistry,
      model: config.model,
      maxTurns: config.maxTurns || 30,
      toolTimeout: config.toolTimeout || 120000,
      workspacePath: this.workspacePath,
      requestApproval: async (message: string) => {
        wsOnEvent({ type: 'tool_approval_request', message });
        return new Promise<boolean>((resolve) => {
          this.pendingApproval = { resolve, toolName: message };
        });
      },
    };

    this.agentLoop = new AgentLoop(agentConfig);

    try {
      for await (const event of this.agentLoop.run(userMessage)) {
        if (this.cancelled) {
          break;
        }
        onEvent(event);
      }
    } catch (error: unknown) {
      const errMsg = error instanceof Error ? error.message : String(error);
      onEvent({ type: "error", message: `Agent 执行异常: ${errMsg}` });
    }
  }

  cancel(): void {
    this.cancelled = true;
  }

  getState() {
    return this.agentLoop?.getState() || { turns: 0, maxTurns: 30, status: "idle" as const };
  }
}
