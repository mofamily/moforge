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

/** 创建 Agent 循环所需的外部配置（来自前端聊天请求携带的 settings） */
export interface BridgeConfig {
  /** LLM 供应商名称（需为 @ai-tool/core 支持的 provider） */
  provider: string;
  /** API 密钥 */
  apiKey: string;
  /** API 基础地址（OpenAI 兼容） */
  baseURL: string;
  /** 模型名 */
  model: string;
  /** 最大对话轮数上限（缺省 30） */
  maxTurns?: number;
  /** 单次工具调用超时，毫秒（缺省 120000） */
  toolTimeout?: number;
  /** Agent 工作目录（缺省后端 cwd） */
  workspacePath?: string;
}

/** 事件回调：Agent 产生任意事件时由桥接层转发给上层（WebSocket） */
export type EventCallback = (event: AgentEvent) => void;

export class AgentBridge {
  /** 当前的 AgentLoop 实例；未运行或已结束时为 null */
  private agentLoop: AgentLoop | null = null;
  /** 工具注册表：同一 bridge 复用一个 registry */
  private toolRegistry: ToolRegistry;
  /** 取消标志：run 循环中检测到即中断遍历 */
  private cancelled = false;
  /** 工作目录 */
  private workspacePath: string;
  /** 待处理的工具审批：等待前端 approve/reject 的 Promise 句柄 */
  private pendingApproval: {
    resolve: (approved: boolean) => void;
    toolName: string;
  } | null = null;

  /**
   * 构造桥接实例。
   *
   * 仅初始化工作目录与工具注册表，AgentLoop 延迟到 run() 时创建，
   * 以便复用 provider 配置与每次请求的最新参数。
   *
   * @param workspacePath 可选工作目录，缺省取进程 cwd
   */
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

  /**
   * 运行一次 Agent 对话。
   *
   * 创建 provider 与 AgentLoop，注入「工具审批」回调（等待前端响应），
   * 随后以迭代方式将每个 Agent 事件透传给 onEvent。循环期间检测 cancelled
   * 标志以支持中断；异常被包装为 error 事件而非向上抛出，保证连接不中断。
   *
   * @param userMessage 用户本轮发送的消息
   * @param config 本次运行的 LLM 与工具配置
   * @param onEvent 事件回调，用于转发给 WebSocket 层
   */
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
      // 工具审批采用「挂起 Promise + 外部唤醒」：Agent 请求审批时暂停，
      // 直到 WS 收到前端的 tool_approval_response 调用 resolveApproval 才继续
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

  /**
   * 请求取消当前运行。
   *
   * 仅置位 cancelled 标志，由 run 循环在下一个事件边界自行退出，
   * 避免外部强行终止导致的资源/状态不一致。
   */
  cancel(): void {
    this.cancelled = true;
  }

  /**
   * 获取当前 Agent 运行态（轮数、上限、状态）。
   *
   * 未运行（无 agentLoop）时返回空闲态占位对象。
   *
   * @returns Agent 状态快照
   */
  getState() {
    return this.agentLoop?.getState() || { turns: 0, maxTurns: 30, status: "idle" as const };
  }
}
