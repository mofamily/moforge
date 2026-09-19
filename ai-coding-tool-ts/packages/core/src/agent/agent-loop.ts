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
  TaskSummary,
  ToolCall,
  ToolResult,
  ExecutionPlan,
  PlanStep,
  Supervision,
  PermissionPreset,
  InterruptResponse,
  InterruptKind,
} from "../types";
import type { ToolRegistry } from "../tools/tool-registry";
import { buildSystemPrompt } from "../prompts/system-prompt";
import { buildPreferenceExtractPrompt } from "../prompts/agent-prompt";
import { DEFAULT_CONFIG } from "../config/default-config";
import { ProjectContextManager, type MofangrcConfig } from "../context/project-context";
import { logOperation, addAllowedCommand, addAllowedPath } from "../security/security-manager";
import { McpManager } from "../mcp/mcp-manager";
import { AutoConfirmGate } from "../planning/auto-confirm-gate";
import {
  resolveToolGate,
  presetToAutoConfirm,
  normalizePermissionPreset,
  normalizeSupervision,
  DEFAULT_PERMISSION_PRESET,
  DEFAULT_SUPERVISION,
} from "./permission-policy";
import { mainAgent } from "./main-agent";
import type { RagService } from "../rag/rag-service";
import type { UserProfileEntry } from "../rag/rag-types";
import { getSessionManager } from "../session/session-manager";
import type { ContextComposer } from "../context/context-composer";
import type { PostProcessor } from "../context/post-processor";
import { unifiedDiff, diffToUnifiedText } from "../utils/diff";

const DEFAULT_MAX_CONTEXT_TOKENS = 8192;

/** §10.7 成本透明:每百万 token 价格（美元），用于成本标签估算。粗粒度映射，后续可接 Provider 真实账单。 */
const COST_PRICE_TABLE: Record<string, { in: number; out: number }> = {
  default: { in: 3, out: 15 },
  "qwen-plus": { in: 0.4, out: 1.2 },
  "qwen-max": { in: 1.6, out: 6.4 },
  "qwen-turbo": { in: 0.2, out: 0.6 },
  "deepseek-chat": { in: 0.27, out: 1.1 },
  "deepseek-reasoner": { in: 0.55, out: 2.19 },
  "deepseek-r1": { in: 0.55, out: 2.19 },
  "gpt-4o": { in: 2.5, out: 10 },
  "gpt-4o-mini": { in: 0.15, out: 0.6 },
  "claude-sonnet-4": { in: 3, out: 15 },
  "claude-opus-4": { in: 15, out: 75 },
};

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
  /** 可选 RAG 服务，用于会话记忆检索与索引 */
  ragService?: RagService;
  /** 会话 ID，用于记忆检索与持久化（默认 'default'） */
  sessionId?: string;
  /** 可选上下文编排器，注入分层记忆（key facts / threads） */
  contextComposer?: ContextComposer;
  /** 可选后置处理器，在轮次完成后做摘要/压缩等后台处理 */
  postProcessor?: PostProcessor;
  /** 执行监督策略（§4.8）：off=不加强 / step=每步确认 / risky-only=仅危险 / full=逐操作。默认 'step' */
  supervision?: Supervision;
  /**
   * 权限预设档位（§4.8.1 四档杠杆）：autonomous / balanced / cautious / strict。默认 'balanced'。
   * 决定工具级门禁松紧与"信任渐进"是否开启；硬底线（dangerous）不受其影响。
   */
  permissionPreset?: PermissionPreset;
  /** 各命令细项覆盖（§4.8「各命令细项开关」）：工具名 → allow/deny/ask，最具体、优先于档位 */
  toolOverrides?: Record<string, "allow" | "deny" | "ask">;
  /**
   * §3.6 预留（B 架构扩展位）：agent 角色（如 coder / reviewer / profile-sync）。
   * 当前**不填、不使用**，未来总 agent 聚合（§3.3）按角色路由画像增量同步。
   */
  agentRole?: string;
  /**
   * §3.6 预留（B 架构扩展位）：父 agent id（指向总 agent / 派发方）。
   * 当前**不填、不使用**，未来嵌套 agent（目录 agent → 总 agent）锚定归属。
   */
  parentAgentId?: string;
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
  /** 当前完整对话消息（含 system / user / assistant / tool） */
  private messages: Message[] = [];
  /** 运行状态（轮次计数、最大轮次、status） */
  private state: AgentState = { turns: 0, maxTurns: 30, status: "idle" };
  /** 从 .mofangrc 解析出的行为规则文本 */
  private projectRules: string | null = null;
  /** .mofangrc 完整配置（allowedCommands/allowedPaths/behavior 等） */
  private mofangrc: MofangrcConfig | null = null;
  /** 项目上下文管理器（探测项目类型、加载 .mofangrc） */
  private projectContext: ProjectContextManager;
  /** MCP 管理器（懒加载，首次 run 时连接已配置服务器） */
  private mcpManager: McpManager | null = null;
  /** RAG 服务（可选，用于记忆注入与索引） */
  private ragService: RagService | null = null;
  /** 会话 ID */
  private sessionId: string = "default";
  /** 最近一次用户输入文本，用于手动指令检测与记忆索引 */
  private lastUserMessage: string = "";
  /** 本轮用户提问原文（问题1/问题2：随轨迹下发供前端组头展示；轮末 summarizeRound 用作总结输入） */
  private currentUserQuestion: string = "";
  /** 上下文编排器（可选） */
  private contextComposer: ContextComposer | null = null;
  /** 后置处理器（可选） */
  private postProcessor: PostProcessor | null = null;
  /** 执行监督策略（§4.8）：控制中断粒度；默认 'step'（每步确认） */
  private supervision: Supervision = DEFAULT_SUPERVISION;
  /** 权限预设档位（§4.8.1）：控制工具级门禁松紧与信任渐进；默认 'balanced' */
  private permissionPreset: PermissionPreset = DEFAULT_PERMISSION_PRESET;
  /** 各命令细项覆盖（§4.8「各命令细项开关」）：工具名 → allow/deny/ask，最具体、优先于档位（硬底线仍绝对优先） */
  private toolOverrides: Record<string, "allow" | "deny" | "ask"> = {};
  /** 挂起的中断等待表：interruptId -> { resolve, stepId }（HITL 中断-恢复，决策①，§4.6） */
  private pendingInterrupts = new Map<
    string,
    { resolve: (r: InterruptResponse) => void; stepId?: string; event?: AgentEvent }
  >();
  /** 中断等待的超时定时器表：interruptId -> timer（断线/超时置 expired，防 generator 永久挂起，§6） */
  private interruptTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** 中断等待超时上限（毫秒），默认 10 分钟 */
  private interruptTimeoutMs = 10 * 60 * 1000;
  /** 已执行轮次计数（用于会话恢复与记忆检索 key） */
  private turnCounter: number = 0;
  /** P1 电路breaker：每工具连续失败计数（成功即清零）。防止坏工具（如 API Key 错误）在多个步骤里反复空转耗尽轮次。 */
  private circuitFailures = new Map<string, number>();
  /** P1 电路breaker：已熔断工具的熔断时间戳；冷却期内对该工具直接返回失败，不再真正执行。 */
  private circuitTrippedAt = new Map<string, number>();
  private readonly circuitThreshold = 5;
  private readonly circuitCooldownMs = 60_000;
  /** P1 任务自检：本次运行是否产生过成功的工具执行 / 文件改动（用于 done 时结构自检） */
  private didProduceAction = false;
  /** §S2：用户画像是否已注入 system prompt（仅首轮注入一次，避免重复/膨胀） */
  private profileInjected: boolean = false;
  /** §S2：上次偏好提炼时间戳（频率限制，避免每条消息都烧一次 LLM） */
  private lastProfileDigestAt: number = 0;
  /** 会话恢复时预加载的历史消息，首次 run 注入后清空 */
  private historyMessages: Message[] = [];
  /** §18.6.1 H1: 取消标志。cancel() 置 true 后,各 await 后检查并提前结束生成器 */
  private aborted = false;
  /** §18.6.1 H1: 取消控制器,信号透传给底层 LLM/工具调用,使其可被中断 */
  private abortController: AbortController | null = null;
  /** #24 实时注入队列：运行中用户「指定发送」的补充信息，主循环每轮开始处并入上下文（场景1：补充/纠错） */
  private pendingInjections: string[] = [];
  /** §6.3/§6.10:文件工具写/改/删后暂存改动，待 tool_end 后统一 yield file_changed（executeWithTimeout 非 generator，无法直接 yield） */
  private pendingFileChanges: Array<{
    path: string;
    operation: "create" | "modify" | "delete";
    oldContent: string;
    newContent: string;
  }> = [];
  /** §10.7 成本透明:累计输入/输出字符（估算 token = 字符/4），支持成本标签实时显示 */
  private costInputChars = 0;
  private costOutputChars = 0;
  /** §10.7 停滞告警:工具执行看门狗定时器（超阈值未结束 → 发 stuck_warning） */
  private stuckTimer: ReturnType<typeof setTimeout> | null = null;
  /** §10.7 停滞告警:待下发的 stuck_warning（看门狗触发后置位，tool_end 后 yield） */
  private pendingStuckWarning: { stepId?: string; stuckSeconds: number; hint: string } | null =
    null;
  /** §10.7 当前步骤 id（executePlan 模式设置，用于 stuck_warning 锚定；run() 直接模式为 undefined） */
  private currentStepId?: string;
  /** 能力 B 轨迹：会话内全局单调轮次（trace.turn 字段，直接模式与计划模式子循环共用同一序列，§4.4） */
  private traceTurnSeq = 0;
  /** 能力 B 轨迹：最近一次 context_info 的 tokenBreakdown，供 context 类 trace 复用（TS 不复算 token，§6.1） */
  private lastContextBreakdown?: Record<string, number>;

  /**
   * 过滤 LLM 输出中可能泄密凭据的文本。
   *
   * 为什么：LLM 可能把 .env 等文件内容回显给用户，包含 sk- / Bearer / GitHub / JWT 等敏感串，
   * 通过正则将其替换为 [REDACTED]，避免凭据在 UI 流式中泄露。
   */
  private filterCredentials(text: string): string {
    return text
      .replace(/sk-[a-zA-Z0-9]{20,}/g, "[API_KEY_REDACTED]")
      .replace(/sk-ant-[a-zA-Z0-9]{20,}/g, "[API_KEY_REDACTED]")
      .replace(/Bearer\s+[a-zA-Z0-9\-_\.]{20,}/gi, "Bearer [TOKEN_REDACTED]")
      .replace(/ghp_[a-zA-Z0-9]{20,}/g, "[GITHUB_TOKEN_REDACTED]")
      .replace(/glpat-[a-zA-Z0-9\-_]{20,}/g, "[GITLAB_TOKEN_REDACTED]")
      .replace(
        /eyJ[a-zA-Z0-9\-_]{30,}\.eyJ[a-zA-Z0-9\-_]{20,}\.[a-zA-Z0-9\-_]{10,}/g,
        "[JWT_REDACTED]",
      );
  }

  constructor(config: AgentLoopConfig) {
    this.provider = config.provider;
    this.toolRegistry = config.toolRegistry;
    this.model = config.model;
    this.maxTurns = config.maxTurns || 30;
    this.maxContextTokens = config.maxContextTokens || DEFAULT_MAX_CONTEXT_TOKENS;
    this.toolTimeout = config.toolTimeout || DEFAULT_CONFIG.agent.toolTimeout;
    this.workspacePath = config.workspacePath || process.cwd();
    this.state.maxTurns = this.maxTurns;
    this.projectContext = new ProjectContextManager(this.workspacePath);
    this.ragService = config.ragService || null;
    this.sessionId = config.sessionId || "default";
    this.contextComposer = config.contextComposer || null;
    this.postProcessor = config.postProcessor || null;
    this.supervision = normalizeSupervision(config.supervision);
    this.permissionPreset = normalizePermissionPreset(config.permissionPreset);
    this.toolOverrides = config.toolOverrides ? { ...config.toolOverrides } : {};
  }

  /**
   * 运行期热更新权限策略（§4.8）。
   *
   * 为什么需要：AgentRegistry 按目录常驻复用 AgentLoop 实例，用户在设置里改了档位后
   * 不会重建实例；若不在每次 runAgent 时同步，改设置将"看起来没生效"。
   *
   * @param preset 权限档位（undefined 表示保持不变）
   * @param supervision 监督粒度（undefined 表示保持不变）
   * @param toolOverrides 各命令细项覆盖（undefined 表示保持不变）
   */
  setPermissionPolicy(
    preset?: PermissionPreset,
    supervision?: Supervision,
    toolOverrides?: Record<string, "allow" | "deny" | "ask">,
  ): void {
    if (preset !== undefined) this.permissionPreset = normalizePermissionPreset(preset);
    if (supervision !== undefined) this.supervision = normalizeSupervision(supervision);
    if (toolOverrides !== undefined) this.toolOverrides = { ...toolOverrides };
  }

  /** 读取当前生效的权限策略（供调试面板/日志展示） */
  getPermissionPolicy(): {
    preset: PermissionPreset;
    supervision: Supervision;
    toolOverrides: Record<string, "allow" | "deny" | "ask">;
  } {
    return {
      preset: this.permissionPreset,
      supervision: this.supervision,
      toolOverrides: { ...this.toolOverrides },
    };
  }

  /**
   * 会话级轮次计数：key=sessionId，value=该会话已发生的用户回合数。
   * 解决 `turnCounter` 是实例级、且 AgentLoop 按目录跨会话复用导致 round 跨会话累积的问题（设计文档 Issue A）。
   */
  private sessionTurns = new Map<string, number>();
  /** 当前 run 对应的会话级轮次（buildTrace 取用，避免直接读实例级 turnCounter） */
  private currentSessionTurn = 0;

  /**
   * 加载历史对话消息到内部上下文（用于会话恢复）
   * 消息将在首次 run() 初始化 system prompt 后注入
   */
  loadHistory(messages: Message[]): void {
    this.historyMessages = messages.filter((m) => m.role !== "system");
    this.turnCounter = Math.floor(this.historyMessages.length / 2);
    // 历史轮次作为本会话起点：让首轮 run 的 round 接续历史，而非从 0 重数
    this.sessionTurns.set(this.sessionId, this.turnCounter);
    this.currentSessionTurn = this.turnCounter > 0 ? this.turnCounter : 0;
  }

  /** 读取当前绑定的会话 id（供后端在跨会话复用同目录 agent 时判断是否需要重新锚定身份）。 */
  getSessionId(): string {
    return this.sessionId;
  }

  /**
   * 将 agent 实例的身份锚定到「当前会话」（Issue A + 隐藏问题 1）。
   * 同一目录的 agent 被跨会话复用时，内部 `sessionId` 仍是旧会话 → `round` 以旧会话计数累积
   * （用户反馈 #61/#60），且上一会话的 `messages` 仍残留在内存中（跨会话消息污染，隐藏问题 1）。
   * 每次运行前由后端调用本方法把身份切到当前会话：
   *  - 清空 `messages`/`historyMessages`，使 `ensureInitialized()` 的 `messages.length>0` 早返回守卫失效，
   *    从而在下一次 run()/executePlan() 时重新装配 system prompt 并注入「当前会话」历史（loadHistory 暂存于 historyMessages），
   *    彻底消除上一会话污染新会话；
   *  - 重置会话级轮次（隐藏问题 3：清理旧会话计数，避免 sessionTurns 随复用无限增长）。
   */
  setSessionId(id: string): void {
    if (this.sessionId === id) return;
    const prev = this.sessionId;
    this.sessionId = id;
    // 清空上一会话对话上下文（含 system prompt）。置空而非保留 system prompt，是为了让
    // ensureInitialized() 的 `messages.length>0` 早返回守卫失效，下次运行重新装配并注入本会话历史。
    this.messages = [];
    this.historyMessages = [];
    // 隐藏问题 3：清理上一会话的轮次计数，避免 sessionTurns 随复用无限增长；
    // 新会话 round 从 0 起算，loadHistory 会按本会话历史修正（无历史则首轮为 1）。
    this.sessionTurns.delete(prev);
    this.sessionTurns.set(id, 0);
    this.currentSessionTurn = 0;
    // 问题2：清空上一会话提问，避免跨会话污染轨迹组头
    this.currentUserQuestion = "";
  }

  /**
   * 首次运行的一次性初始化（run() 与 executePlan() 共用，消除两处复制粘贴，§6 去重）：
   *  1. 载入 .mofangrc 行为规则，并将其 allowedCommands/allowedPaths 注入安全白名单；
   *  2. 发现并连接 MCP 服务器，注册其代理工具（tools 暴露给 LLM）；
   *  3. 注册 RAG 检索 / 索引工具（若配置了 ragService）；
   *  4. 探测项目类型、构建 system prompt、注入 loadHistory 预加载的历史对话。
   * 幂等：仅在 `messages` 为空（尚未初始化）时执行；双路径都先 await 本方法再继续各自主循环。
   */
  private async ensureInitialized(): Promise<void> {
    if (this.messages.length > 0) return;

    if (this.projectRules === null) {
      try {
        this.mofangrc = await this.projectContext.loadMofangrc();
        this.projectRules = this.mofangrc?.behavior || null;
      } catch {
        /* .mofangrc 缺失非致命 */
      }
    }
    // 安全规则自定义：从 .mofangrc 注入额外允许的命令和路径
    if (this.mofangrc) {
      if (this.mofangrc.allowedCommands) {
        for (const cmd of this.mofangrc.allowedCommands) addAllowedCommand(cmd);
      }
      if (this.mofangrc.allowedPaths) {
        for (const p of this.mofangrc.allowedPaths) addAllowedPath(p);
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
            for (const tool of proxyTools) this.toolRegistry.register(tool);
          }
        }
      } catch {
        /* MCP init failure is non-fatal */
      }
    }

    // RAG 工具注册
    if (this.ragService) {
      const { createRagTool, createRagIndexTool } = await import("../tools/rag-tool");
      try {
        this.toolRegistry.register(createRagTool(this.ragService));
        this.toolRegistry.register(createRagIndexTool(this.ragService));
      } catch {
        /* rag tool already registered */
      }
    }

    await this.projectContext.detectProject();
    const rules = this.projectRules || undefined;
    this.messages.push({
      role: "system",
      content: buildSystemPrompt(rules, this.model, this.workspacePath),
    });

    // §S2：确保全局 MainAgent 单例持有同一 RagService（使其 queryUserProfile/recordUserBehavior 可用，消除死代码）
    try {
      mainAgent.setRagService(this.ragService);
    } catch {
      /* best-effort */
    }

    // 注入历史对话上下文（如果通过 loadHistory 预加载了）
    if (this.historyMessages.length > 0) {
      for (const m of this.historyMessages) this.messages.push(m);
      this.historyMessages = [];
    }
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
    const systemMsg = this.messages.find((m) => m.role === "system");
    let currentTokens = systemMsg ? await this.provider.countTokens([systemMsg], this.model) : 0;
    const keep: Message[] = systemMsg ? [systemMsg] : [];

    // 从后往前扫描，保留最近的消息
    const nonSystem = this.messages.filter((m) => m.role !== "system");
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
    tools?: ReturnType<ToolRegistry["getDefinitions"]>,
    maxRetries = 3,
    signal?: AbortSignal,
  ): AsyncGenerator<{
    content: string;
    toolCalls: ToolCall[];
    finishReason: string | null;
    reasoning?: string | null;
    usage?: { promptTokens?: number; completionTokens?: number };
  }> {
    let lastError: unknown;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        let fullContent = "";
        let finalToolCalls: ToolCall[] = [];
        let finishReason: string | null = null;
        let lastUsage: { promptTokens?: number; completionTokens?: number } | undefined;

        for await (const chunk of this.provider.chat(messages, {
          model: this.model,
          tools,
          signal,
        })) {
          // §H2：推理流（reasoning_content）原样透传为 reasoning 字段，
          // 不再丢弃——这是「真实 LLM 思考流」可见化的数据源头。
          if (chunk.reasoning_content) {
            yield {
              content: "",
              toolCalls: [],
              finishReason: null,
              reasoning: chunk.reasoning_content,
            };
          }
          if (chunk.content) {
            fullContent += chunk.content;
            yield {
              content: chunk.content,
              toolCalls: [],
              finishReason: null,
              reasoning: null,
              usage: chunk.usage,
            };
          }
          if (chunk.usage) lastUsage = chunk.usage;
          if (chunk.toolCalls && chunk.toolCalls.length > 0) {
            finalToolCalls = chunk.toolCalls;
          }
          if (chunk.finishReason === "tool_calls") {
            finishReason = "tool_calls";
            break;
          }
          if (chunk.finishReason === "stop") {
            finishReason = "stop";
            break;
          }
        }
        yield {
          content: "",
          toolCalls: finalToolCalls,
          finishReason,
          reasoning: null,
          usage: lastUsage,
        };
        return;
      } catch (error: unknown) {
        lastError = error;
        const errMsg = error instanceof Error ? error.message : String(error);
        const isRetryable =
          errMsg.includes("429") ||
          errMsg.includes("rate") ||
          errMsg.includes("timeout") ||
          errMsg.includes("5") || // 5xx server errors
          errMsg.includes("ECONNRESET") ||
          errMsg.includes("ETIMEDOUT");

        if (!isRetryable || attempt >= maxRetries - 1) {
          throw error;
        }

        // 指数退避: 1s, 2s, 4s
        const delay = Math.pow(2, attempt) * 1000;
        yield {
          content: `\n[重试 ${attempt + 1}/${maxRetries - 1}，等待 ${delay / 1000}s...]`,
          toolCalls: [],
          finishReason: null,
        };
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
  /**
   * §18.6.1 H1: 取消当前运行。置 aborted 标志并中断底层 AbortController,
   * 使 blocked 在 await provider.chat / 工具等待的循环在下次检查时提前结束。
   * 幂等:多次调用安全。
   */
  cancel(): void {
    if (this.aborted) return;
    this.aborted = true;
    this.abortController?.abort();
  }

  /** §10.7 成本透明:根据累计字符估算 token 与成本，产出 cost_update 事件。估算系数 chars/4，价格按模型粗粒度映射。 */
  private buildCostUpdate(): AgentEvent {
    const inputTokens = Math.round(this.costInputChars / 4);
    const outputTokens = Math.round(this.costOutputChars / 4);
    const price = COST_PRICE_TABLE[this.model] ?? COST_PRICE_TABLE.default;
    const estimatedCostUsd =
      (inputTokens / 1_000_000) * price.in + (outputTokens / 1_000_000) * price.out;
    return {
      type: "cost_update",
      sessionId: this.sessionId,
      inputTokens,
      outputTokens,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
    };
  }

  async *run(userMessage: string | ContentBlock[]): AsyncGenerator<AgentEvent> {
    // §18.6.1 H1: 每次运行重置取消状态并新建控制器
    this.aborted = false;
    this.abortController = new AbortController();
    // §10.7 成本透明:每次运行（run/executePlan）重置累计，使 cost_update 反映「本次任务」消耗，
    // 而非 AgentLoop 实例（跨任务复用时）的终身累计；配合后端增量累加得到准确的会话总成本。
    this.costInputChars = 0;
    this.costOutputChars = 0;

    // 首次调用时初始化（run() 与 executePlan() 共用，见 ensureInitialized）：
    // system prompt + 项目规则 + MCP/RAG 工具 + 历史注入
    await this.ensureInitialized();

    const userText =
      typeof userMessage === "string"
        ? userMessage
        : userMessage.find((b) => b.type === "text")?.text || "";
    this.lastUserMessage = userText;
    this.currentUserQuestion = userText;

    // §S2：查询增强——首轮把跨会话用户画像注入 system prompt（所有路径共享、不被裁剪、不重复注入）
    if (!this.profileInjected) {
      this.profileInjected = true;
      try {
        const profile = await mainAgent.queryUserProfile(userText, 5);
        if (profile.length > 0) {
          const sys = this.messages[0];
          if (sys && typeof sys.content === "string") {
            sys.content +=
              "\n\n[User profile — learned from past sessions, apply when relevant]\n" +
              profile.map((p) => `- (${p.kind}) ${p.summary}`).join("\n");
          }
        }
      } catch {
        /* 画像检索失败非致命，降级为空上下文继续 */
      }
    }

    // 会话记忆检索：在首次对话时注入相关历史轮次
    this.turnCounter++;
    // 设计文档 Issue A：round 改为会话级轮次——同一目录 agent 跨会话复用时不再累积
    const sessionTurn = (this.sessionTurns.get(this.sessionId) ?? 0) + 1;
    this.sessionTurns.set(this.sessionId, sessionTurn);
    this.currentSessionTurn = sessionTurn;

    let activeMessages: Message[];

    if (this.contextComposer) {
      try {
        this.messages.push({ role: "user", content: userMessage });
        const assembly = await this.contextComposer.compose(
          this.sessionId,
          userText,
          // compose() 会自行把 currentMessage 作为 currentSection 追加到末尾，
          // 因此这里传入的 recentMessages 必须排除「当前这条用户消息」，
          // 否则当前问题会在组装结果里出现两次（既在近期段落又在 currentSection）。
          this.messages.slice(0, -1),
          this.turnCounter,
        );
        activeMessages = assembly.messages;
        yield {
          type: "context_info",
          metadata: assembly.metadata,
        } as AgentEvent;
        // 能力 B 轨迹：缓存 token 拆解供后续 context 类 trace 复用（TS 不复算 token，§6.1）
        if (assembly.metadata?.tokenBreakdown) {
          this.lastContextBreakdown = assembly.metadata.tokenBreakdown as Record<string, number>;
        }
      } catch {
        this.messages.push({ role: "user" as const, content: userMessage });
        activeMessages = [...this.messages];
      }
    } else if (this.ragService && this.messages.length === 1) {
      // 复用 injectRetrievalContext：注入历史对话 + 跨会话画像 + 过往任务（与 executePlan 一致）
      try {
        await this.injectRetrievalContext(userText);
      } catch {
        /* memory retrieval failure is non-fatal */
      }

      this.messages.push({ role: "user", content: userMessage });
      activeMessages = this.messages;
    } else {
      this.messages.push({ role: "user", content: userMessage });
      activeMessages = this.messages;
    }

    // ---- 主循环 ----
    for (let turn = 0; turn < this.maxTurns; turn++) {
      this.state = { ...this.state, turns: turn + 1, status: "thinking" };

      // #24 实时注入：把运行中用户补充的信息并入当前上下文，令 LLM 重新推理（场景1 补充/纠错）。
      // 每轮开始处消费 pendingInjections，同步 this.messages 与 activeMessages 双数组，并下发 injection 事件。
      if (this.pendingInjections.length > 0) {
        const injections = this.pendingInjections;
        this.pendingInjections = [];
        for (const inj of injections) {
          const userMsg: Message = { role: "user", content: `[用户中途补充] ${inj}` };
          this.messages.push(userMsg);
          if (activeMessages !== this.messages) {
            activeMessages.push(userMsg);
          }
          yield { type: "injection", content: inj } as AgentEvent;
        }
      }

      // Token 检查与裁剪：超出限制时保留最新消息
      const estimated = await this.provider.countTokens(activeMessages, this.model);
      if (estimated > this.maxContextTokens * 0.85) {
        this.messages = activeMessages;
        await this.trimMessages();
        activeMessages = this.messages;
      }

      // §10.7 成本透明:累计输入字符（估算 token = 字符/4）
      this.costInputChars += JSON.stringify(activeMessages).length;

      const tools = this.toolRegistry.getDefinitions();
      let fullContent = "";
      let finalToolCalls: ToolCall[] = [];

      // ===== 能力 B 轨迹埋点：context + llm_request（每轮一次，脱敏后下发，§6.1）=====
      this.traceTurnSeq++;
      const traceTurn = this.traceTurnSeq;
      const sysPrompt = typeof this.messages[0]?.content === "string" ? this.messages[0].content : "";
      const recentMsgs = activeMessages.filter((m) => m.role !== "system");
      yield this.buildTrace({
        turn: traceTurn,
        stepId: null,
        kind: "context",
        systemPromptPreview: this.filterCredentials(sysPrompt.slice(0, 2000)),
        memoryCount: this.lastContextBreakdown ? (this.lastContextBreakdown.memoryItems ?? this.lastContextBreakdown.memoryTurns ?? 0) : 0,
        recentCount: recentMsgs.length,
        tokenBreakdown: this.lastContextBreakdown
          ? {
              recentMessages: this.lastContextBreakdown.recentMessages ?? 0,
              memoryTurns: this.lastContextBreakdown.memoryTurns ?? 0,
              systemPrompt: this.lastContextBreakdown.systemPrompt ?? 0,
              topicSummaries: this.lastContextBreakdown.topicSummaries ?? 0,
              currentMessage: this.lastContextBreakdown.currentMessage ?? 0,
              total: this.lastContextBreakdown.total ?? 0,
            }
          : undefined,
      });
      yield this.buildTrace({
        turn: traceTurn,
        stepId: null,
        kind: "llm_request",
        model: this.model,
        toolsCount: tools.length,
        promptPreview: this.filterCredentials(JSON.stringify(activeMessages).slice(0, 2000)),
      });
      let turnUsage: { promptTokens?: number; completionTokens?: number; cacheReadTokens?: number } | undefined;

      try {
        for await (const chunk of this.retryChat(
          activeMessages,
          tools.length > 0 ? tools : undefined,
          3,
          this.abortController?.signal,
        )) {
          // §H2：推理流可见化——reasoning_content 转为 thinking(chat) 事件
          if (chunk.reasoning) {
            this.costOutputChars += chunk.reasoning.length;
            yield {
              type: "thinking",
              phase: "chat",
              content: this.filterCredentials(chunk.reasoning),
            };
          }
          if (chunk.content) {
            this.costOutputChars += chunk.content.length;
            fullContent += chunk.content;
            yield { type: "text", content: this.filterCredentials(chunk.content) };
          }
          // §10.7 成本透明:若 Provider 返回真实用量则采用（优先于估算）
          if (chunk.usage) {
            turnUsage = chunk.usage;
            this.costInputChars = Math.max(
              this.costInputChars,
              (chunk.usage.promptTokens ?? 0) * 4,
            );
            this.costOutputChars = Math.max(
              this.costOutputChars,
              (chunk.usage.completionTokens ?? 0) * 4,
            );
          }
          if (chunk.toolCalls && chunk.toolCalls.length > 0) {
            finalToolCalls = chunk.toolCalls;
          }
          if (chunk.finishReason === "tool_calls") break;
          if (chunk.finishReason === "stop") break;
          // §18.6.1 H1: 流式期间若被取消,立即结束生成器
          if (this.aborted) break;
        }

        // ===== 能力 B 轨迹埋点：llm_response（含单次 tokenUsage，层1，§6.1）=====
        const finishReason =
          finalToolCalls.length > 0 ? "tool_calls" : fullContent ? "stop" : "length";
        yield this.buildTrace({
          turn: traceTurn,
          stepId: null,
          kind: "llm_response",
          finishReason,
          toolCallsCount: finalToolCalls.length,
          completionPreview: this.buildResponsePreview(fullContent, finalToolCalls),
          tokenUsage: turnUsage
            ? {
                prompt: turnUsage.promptTokens ?? 0,
                completion: turnUsage.completionTokens ?? 0,
                total: (turnUsage.promptTokens ?? 0) + (turnUsage.completionTokens ?? 0),
                cache: turnUsage.cacheReadTokens ?? 0,
              }
            : this.estimateTokenUsage(activeMessages, fullContent),
        });

        // §18.6.1 H1: 取消后提前收尾
        if (this.aborted) {
          // 记忆补漏：取消也必须索引本轮（否则该轮永久不可召回 → 记忆恒 0）
          await this.indexTurnMemory(fullContent || "");
          yield { type: "done", cancelled: true } as AgentEvent;
          return;
        }
      } catch (error: unknown) {
        const errMsg = error instanceof Error ? error.message : String(error);
        // 能力 B 轨迹：LLM 调用失败时仍补一条 llm_response(error) 轨迹，
        // 否则右栏该轮只剩 context + llm_request、缺响应，用户会看到「缺少了一个」（如 API 访问被拒绝→任务暂停场景）。
        yield this.buildTrace({
          turn: traceTurn,
          stepId: null,
          kind: "llm_response",
          finishReason: "error",
          error: this.filterCredentials(errMsg),
        });
        yield { type: "error", message: `LLM 调用失败: ${errMsg}` };
        this.state = { ...this.state, status: "error" };
        return;
      }

      // ---- 情况 1: 纯文本回复（无工具调用）----
      if (finalToolCalls.length === 0 && fullContent) {
        // 检测 Agent 是否在让用户手动操作文件
        const shouldRetryWithTools = detectManualInstruction(fullContent, this.lastUserMessage);
        if (shouldRetryWithTools) {
          this.messages.push({ role: "assistant", content: fullContent });
          const followUp =
            "请直接使用 write_file/edit_file 工具来执行上述操作，不要告诉我手动去做。请立即使用工具完成。";
          this.messages.push({ role: "user", content: followUp });
          activeMessages = this.messages;
          continue;
        }

        this.messages.push({ role: "assistant", content: fullContent });
        if (this.contextComposer) {
          activeMessages.push({ role: "assistant", content: fullContent });
        }
        await this.indexTurnMemory(fullContent);
        // 后置处理：异步对完成的轮次做摘要/压缩，回收长上下文占用（不阻塞主流程）
        if (this.postProcessor) {
          const thread = (this.postProcessor as any).threadManager?.getThreadForTurn?.(
            this.sessionId,
            this.turnCounter,
          );
          if (thread) {
            this.postProcessor
              .process(
                this.sessionId,
                this.turnCounter,
                thread.id,
                this.lastUserMessage,
                fullContent,
                { provider: this.provider },
              )
              .catch(() => {});
          }
        }
        yield this.buildCostUpdate();
        // P1 任务自检（结构级，零额外 LLM 成本）：用户请求明显是「要做事」但全程未产生任何成功的工具/文件改动，
        // 可能并未真正完成操作 → 以 non-fatal 的 stuck_warning 提示用户核对，不阻断流程。
        if (!this.didProduceAction && this.looksLikeActionRequest(this.lastUserMessage)) {
          yield {
            type: "stuck_warning",
            stuckSeconds: 0,
            hint: "自检提醒：本次对话未检测到任何工具执行或文件改动，可能未实际完成您要求的操作，请核对结果。",
          } as AgentEvent;
        }
        yield { type: "done" };
        // §S2：对话完成后 best-effort 提炼并沉淀用户偏好（后台进行，不阻塞主流程）
        void this.digestProfile();
        this.state = { ...this.state, status: "done" };
        return;
      }

      // ---- 情况 2: 工具调用 ----
      if (finalToolCalls.length > 0) {
        this.state = { ...this.state, status: "acting" };

        // 将 LLM 的 tool_calls 消息加入历史
        this.messages.push({
          role: "assistant",
          content: fullContent || "",
          tool_calls: finalToolCalls,
        });
        if (this.contextComposer) {
          activeMessages.push({
            role: "assistant",
            content: fullContent || "",
            tool_calls: finalToolCalls,
          });
        }

        // 逐个执行工具
        for (const tc of finalToolCalls) {
          // §18.6.1 H1: 工具执行前若已取消,直接收尾
          if (this.aborted) {
            // 记忆补漏：取消也必须索引本轮（否则该轮永久不可召回 → 记忆恒 0）
            await this.indexTurnMemory(fullContent || "");
            yield { type: "done", cancelled: true } as AgentEvent;
            return;
          }
          const toolName = tc.function.name;
          let params: Record<string, unknown>;
          try {
            params = JSON.parse(tc.function.arguments);
          } catch {
            params = {};
          }

          // #33 ask_user：模型主动向用户提问（choice/input）→ 等待回答，回答作为工具结果回灌，不经权限门
          if (toolName === "ask_user") {
            const askResult = yield* this.handleAskUser(
              params,
              undefined,
              undefined,
              this.contextComposer ? activeMessages : undefined,
            );
            yield { type: "tool_end", toolCallId: tc.id, toolName, result: askResult };
            const askMsg: Message = {
              role: "tool",
              tool_call_id: tc.id,
              content: askResult.success ? (askResult.output || "") : `错误: ${askResult.error}`,
            };
            this.messages.push(askMsg);
            if (this.contextComposer) activeMessages.push(askMsg);
            continue;
          }

          const tool = this.toolRegistry.get(toolName);
          const safeLevel = tool?.riskLevel || "safe";
          const needsApprove = tool?.requiresApproval || false;
          const normalizedLevel: "safe" | "risky" | "dangerous" =
            safeLevel === "moderate" ? "risky" : (safeLevel as "safe" | "risky" | "dangerous");

          yield {
            type: "tool_start",
            toolCallId: tc.id,
            toolName,
            params,
            riskLevel: safeLevel,
            requiresApproval: needsApprove,
          };

          // 统一 HITL 工具门（§4.6/§4.8）：与 executePlan 共用 gateToolExecution，run() 直接模式也需确认
          // extraSink：仅 contextComposer 模式下 activeMessages 与 this.messages 不同源，需同步写入（§复核修复）
          const proceed = yield* this.gateToolExecution(
            toolName,
            params,
            normalizedLevel,
            needsApprove,
            undefined,
            undefined,
            this.contextComposer ? activeMessages : undefined,
          );
          if (!proceed) continue;

          // 工具执行超时保护：复用 executeWithTimeout（与 runStepReAct 共用）
          const toolStart = Date.now();
          try {
            const result = await this.executeWithTimeout(toolName, params);

            yield { type: "tool_end", toolCallId: tc.id, toolName, result };
            // 能力 B 轨迹埋点：tool（脱敏 + 耗时）
            yield* this.yieldToolTrace(traceTurn, null, toolName, params, result, Date.now() - toolStart);

            // §6.3/§6.10:文件改动 → 下发 file_changed（带 unified diff，供 Inline Diff 逐条 accept/reject）
            if (this.pendingFileChanges.length) {
              for (const fc of this.pendingFileChanges) {
                const diffResult = unifiedDiff(fc.oldContent, fc.newContent);
                yield {
                  type: "file_changed",
                  path: fc.path,
                  operation: fc.operation,
                  oldContent: fc.oldContent,
                  newContent: fc.newContent,
                  diff: diffToUnifiedText(diffResult),
                  additions: diffResult.additions,
                  deletions: diffResult.deletions,
                } as AgentEvent;
              }
              this.pendingFileChanges = [];
            }
            // §10.7 停滞告警:看门狗触发 → 下发 stuck_warning
            if (this.pendingStuckWarning) {
              yield { type: "stuck_warning", ...this.pendingStuckWarning } as AgentEvent;
              this.pendingStuckWarning = null;
            }
            // §10.7 成本透明:每步结束更新成本标签
            yield this.buildCostUpdate();

            // 记录操作日志
            logOperation({
              timestamp: new Date().toISOString(),
              tool: toolName,
              params: JSON.stringify(params),
              success: result.success,
              outputPreview: result.output || result.error || "",
            }).catch(() => {});

            this.messages.push({
              role: "tool",
              tool_call_id: tc.id,
              content: result.success ? result.output : `错误: ${result.error}`,
            });
            if (this.contextComposer) {
              activeMessages.push({
                role: "tool",
                tool_call_id: tc.id,
                content: result.success ? result.output : `错误: ${result.error}`,
              });
            }
          } catch (timeoutErr: unknown) {
            const timeoutMsg =
              timeoutErr instanceof Error ? timeoutErr.message : String(timeoutErr);
            const timeoutResult = {
              success: false,
              output: "",
              error: timeoutMsg,
            };
            yield { type: "tool_end", toolCallId: tc.id, toolName, result: timeoutResult };
            // 能力 B 轨迹埋点：tool（超时失败，脱敏 + 耗时）
            yield* this.yieldToolTrace(traceTurn, null, toolName, params, timeoutResult, Date.now() - toolStart);

            logOperation({
              timestamp: new Date().toISOString(),
              tool: toolName,
              params: JSON.stringify(params),
              success: false,
              outputPreview: timeoutMsg,
            }).catch(() => {});

            this.messages.push({
              role: "tool",
              tool_call_id: tc.id,
              content: `错误: ${timeoutMsg}`,
            });
            if (this.contextComposer) {
              activeMessages.push({
                role: "tool",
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
      // 记忆补漏：异常空回复同样索引本轮提问
      await this.indexTurnMemory(fullContent || "");
      yield { type: "done" };
      this.state = { ...this.state, status: "done" };
      return;
    }

    // 达到最大轮次
    // 记忆补漏：达到最大轮次也必须索引 —— 长工具链轮次全部漏索引是「记忆恒 0」的主因之一。
    // 注意此处已脱离 for 循环作用域取不到 fullContent，故只索引用户提问。
    await this.indexTurnMemory("");
    yield {
      type: "text",
      content: this.filterCredentials("\n(已达到最大对话轮次，请重新描述您的问题)"),
    };
    yield { type: "done" };
    this.state = { ...this.state, status: "done" };
  }

  /**
   * 单步重跑（§6.7 ↻）：同参重跑某工具调用，独立产出 tool_start / tool_end / file_changed / cost_update 事件流。
   * 不进入主对话循环、不消耗 LLM，仅复用工具执行链路（含安全路径校验与文件改动回调）。
   */
  /**
   * 在已运行的会话上下文中「重跑」单个工具（供 Web 端手动重试/补执行场景）。
   *
   * 与 run() 主循环的区别：不重新走 ReAct 推理，仅对指定工具走一次
   * 门控（gateToolExecution，危险工具仍需 HITL 授权）→ 执行 → 回流事件。
   * 用于用户对已生成但未执行的工具调用进行补跑。
   *
   * @param toolName 要重跑的工具名
   * @param params 工具入参
   * @yields tool_start / tool_end / file_changed / stuck_warning / cost_update 等事件
   */
  async *runSingleTool(
    toolName: string,
    params: Record<string, unknown>,
  ): AsyncGenerator<AgentEvent> {
    const tool = this.toolRegistry.get(toolName);
    const safeLevel = tool?.riskLevel || "safe";
    const needsApprove = tool?.requiresApproval || false;
    const normalizedLevel: "safe" | "risky" | "dangerous" =
      safeLevel === "moderate" ? "risky" : (safeLevel as "safe" | "risky" | "dangerous");
    const tcId = `rerun-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    yield {
      type: "tool_start",
      toolCallId: tcId,
      toolName,
      params,
      riskLevel: safeLevel,
      requiresApproval: needsApprove,
    };

    // 危险工具重跑仍需 HITL 授权
    const proceed = yield* this.gateToolExecution(
      toolName,
      params,
      normalizedLevel,
      needsApprove,
      undefined,
      undefined,
    );
    if (!proceed) return;

    try {
      const result = await this.executeWithTimeout(toolName, params);
      yield { type: "tool_end", toolCallId: tcId, toolName, result };

      // 文件改动 / 停滞 / 成本 与主线一致
      if (this.pendingFileChanges.length) {
        for (const fc of this.pendingFileChanges) {
          const diffResult = unifiedDiff(fc.oldContent, fc.newContent);
          yield {
            type: "file_changed",
            path: fc.path,
            operation: fc.operation,
            oldContent: fc.oldContent,
            newContent: fc.newContent,
            diff: diffToUnifiedText(diffResult),
            additions: diffResult.additions,
            deletions: diffResult.deletions,
          } as AgentEvent;
        }
        this.pendingFileChanges = [];
      }
      if (this.pendingStuckWarning) {
        yield { type: "stuck_warning", ...this.pendingStuckWarning } as AgentEvent;
        this.pendingStuckWarning = null;
      }
      yield this.buildCostUpdate();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      yield {
        type: "tool_end",
        toolCallId: tcId,
        toolName,
        result: { success: false, output: "", error: msg },
      };
    }
  }

  /** 已完成会话记忆索引的轮次键（`sessionId:sessionTurn`），保证每轮只索引一次（幂等）。 */
  private indexedMemoryRounds = new Set<string>();

  /**
   * 把本轮「用户提问 + 助手回答」双写进会话记忆向量集合（best-effort）。
   *
   * 用于跨会话召回：后续会话可通过 injectRetrievalContext → searchConversation 找回历史上下文。
   * 仅在配置了 ragService 且存在用户输入时才索引；失败非致命（不影响主流程）。
   * 助手内容截断到 2000 字符以控成本。
   *
   * @param assistantContent 本轮助手文本
   */
  private async indexTurnMemory(assistantContent: string): Promise<void> {
    if (!this.ragService || !this.lastUserMessage) return;
    // 幂等：本轮已被某个终态入口索引过就跳过，避免「取消 / 空回复 / 超轮」多处收尾重复写入同一轮。
    const roundKey = `${this.sessionId}:${this.currentSessionTurn ?? this.state.turns}`;
    if (this.indexedMemoryRounds.has(roundKey)) return;
    this.indexedMemoryRounds.add(roundKey);
    try {
      const now = Date.now();
      const turns: import("../rag/rag-types").ConversationTurn[] = [
        {
          turnId: this.state.turns,
          role: "user",
          content: this.lastUserMessage,
          timestamp: now - 1,
        },
      ];
      // 助手答复可能为空（取消 / 达到最大轮次 / 空回复）：此时仍索引「用户提问」，
      // 保证该轮后续可被检索到 —— 否则这些轮次永远不进向量库，触发「记忆恒 0」。
      if (assistantContent && assistantContent.trim()) {
        turns.push({
          turnId: this.state.turns,
          role: "assistant",
          content: assistantContent.slice(0, 2000),
          timestamp: now,
        });
      }
      await this.ragService.indexConversation(this.sessionId, turns);
    } catch {
      /* memory indexing failure is non-fatal */
    }
  }

  /** 返回当前运行状态快照（轮次计数、最大轮次、status），供 UI 展示进度 */
  getState(): AgentState {
    return { ...this.state };
  }

  /** 返回当前使用的模型标识（供用量统计按模型聚合，P0 / §10.7） */
  getModel(): string {
    return this.model;
  }

  /**
   * 生成短随机 id（用于 interruptId 等），避免引入额外依赖。
   */
  private genId(): string {
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  /**
   * 生成 RFC4122 v4 风格的 UUID（无外部依赖，Node / 浏览器通用），用于 trace 条目 id。
   */
  private genUuid(): string {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  /**
   * 组装一条能力 B 轨迹事件（绑定会话、带时间戳与 UUID），供 `yield` 下发。
   * 调用方只需填除 id / sessionId / ts 外的字段。
   */
  /** 当前会话的第几轮用户对话（从 1）。
   *  用 turnCounter（每次真实用户提问 +1，run() 入口 567 行）而非「user 消息条数」——
   *  因为计划模式的步骤聚焦指令、检索上下文注入、授权/拒绝回流都是合成 user 消息，
   *  若数消息条数会把一轮拆成多个 round，导致轨迹被拆散到外层（用户反馈 #1/#9）。
   *  turnCounter 保证「一次用户提问触发的一整轮 agent 循环（含计划多步骤）共享同一 round」，
   *  前端按 round 分组即为「用户问题 → 其下完整调用周期」。 */
  private currentRound(): number {
    return this.currentSessionTurn > 0 ? this.currentSessionTurn : 1;
  }

  /**
   * 能力 B：构造 llm_response 的文本预览。
   * 工具调用轮次模型通常无正文输出（其输出即 tool_calls），此前 completionPreview 为空，
   * 轨迹「响应」节点只剩标题、正文为空，用户误以为响应未被记录。这里在无正文时
   * 回退为工具调用摘要，保证响应节点始终有可读内容（不影响有正文的正常轮次）。
   */
  private buildResponsePreview(fullContent: string, toolCalls: ToolCall[]): string {
    if (fullContent && fullContent.trim()) {
      return this.filterCredentials(fullContent.slice(0, 2000));
    }
    if (toolCalls && toolCalls.length > 0) {
      const names = toolCalls
        .map((tc: any) => tc?.function?.name || tc?.name || "tool")
        .filter(Boolean)
        .slice(0, 20)
        .join(", ");
      return this.filterCredentials(`[本轮无正文输出，模型请求调用工具] ${names}`);
    }
    return "";
  }

  private buildTrace(
    entry: Omit<import("../types/agent").TraceEntry, "id" | "sessionId" | "ts">,
  ): AgentEvent {
    return {
      type: "trace",
      entry: {
        id: this.genUuid(),
        sessionId: this.sessionId,
        ts: new Date().toISOString(),
        round: this.currentRound(),
        userQuestion: this.currentUserQuestion,
        ...entry,
      },
    } as AgentEvent;
  }

  /**
   * 问题1：真正调用大模型生成本轮对话的结构化总结（此前是 Web 侧本地拼接，非模型生成）。
   * 返回 TaskSummary；任何失败都回退到本地机械汇总，保证前端永远有汇总卡。
   * @param round 会话级轮次（与轨迹 round 一致）
   */
  async summarizeRound(
    round: number,
    outcome: "done" | "cancelled" | "error" = "done",
  ): Promise<TaskSummary> {
    const userQ = (this.currentUserQuestion || this.lastUserMessage || "").trim();
    const transcript = this.buildRoundTranscript();
    // #31：终态提示——取消/中断时明确要求 LLM 不要谎报"已完成"
    const outcomeHint =
      outcome === "cancelled"
        ? "\n注意：本轮任务被用户**中途取消**，请在 overview 中如实说明「本轮未跑完/已取消」，不要把未完成的步骤写成已完成。"
        : outcome === "error"
          ? "\n注意：本轮任务**因错误中断**，请在 overview 中如实说明中断原因，并把未完成的部分列入 sections。"
          : "";
    const prompt = [
      "你是一个严谨的工程助理。下面是一轮墨坊与用户的对话记录。",
      "请为该轮对话生成一份「结果报告」，严格按以下 JSON 输出（不要添加任何解释文字或 markdown 代码块围栏）：",
      '{ "overview": "先直接回答用户本轮问题（结论/答案/产出物），再一句话说明总体结果",',
      '  "sections": [',
      '    { "severity": "ok",       "title": "已完成",     "detail": "本轮做成的事/成功项，逐条一句话" },',
      '    { "severity": "critical", "title": "失败与问题", "detail": "失败/报错/未达成的项（没有则省略此条）" },',
      '    { "severity": "major",    "title": "待你决策",   "detail": "需要用户拍板或下一步要做的事（没有则省略此条）" }',
      "  ],",
      '  "decisions": ["需要用户决策的事项，逐条字符串；没有则空数组"] }',
      "要求：sections 至少给出「已完成」一类；有失败必须给「失败与问题」；有需要用户拿主意的必须给「待你决策」并同步写入 decisions。",
      "【overview 硬性要求】overview 必须首先回应用户的问题本身：用户问「这是什么/有哪些/为什么」，就先给出对应的答案、清单或结论；用户要求「改/做/生成」，就先说明最终产出物（文件路径、内容要点、是否成功）。严禁把 overview 写成过程流水账（如「调用了 N 次工具」「读了某个文件」）——工具调用只是手段，工具结果才是答案；过程统计另有字段承载，不要写进 overview。",
      "【内容来源】只能依据下方对话记录中真实出现的信息作答，不得编造未读到的文件内容或未执行的结论；记录里没有的信息就如实说「记录中未体现」。",
      outcomeHint,
      "",
      `用户本轮的问题：\n${userQ || "(未记录)"}`,
      "",
      `本轮对话记录：\n${transcript}`,
    ]
      .filter(Boolean)
      .join("\n");

    let raw = "";
    try {
      const stream = await this.provider.chat([{ role: "user", content: prompt }], {
        model: this.model,
        maxTokens: 800,
        temperature: 0.2,
      });
      for await (const chunk of stream) {
        if (chunk.content) raw += chunk.content;
      }
    } catch {
      return this.buildLocalRoundSummary(userQ, outcome);
    }
    return this.parseRoundSummary(raw, userQ, outcome);
  }

  /** 抽取本轮对话记录（从最后一条 user 消息到结尾，剔除 system，截断到 6k 字） */
  private buildRoundTranscript(): string {
    const msgs = this.messages;
    let start = 0;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === "user") {
        start = i;
        break;
      }
    }
    return msgs
      .slice(start)
      .filter((m) => m.role !== "system")
      .map((m) => {
        const c = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
        const tc = (m as any).tool_calls?.length
          ? `\n[工具调用: ${(m as any).tool_calls.map((t: any) => t.function?.name).join(", ")}]`
          : "";
        // 工具结果才是「答案」的来源：标注角色并单条截断 1200 字，避免被 6k 总限整体截掉
        const role = m.role === "tool" ? "工具结果" : m.role === "user" ? "User" : "Assistant";
        const body = m.role === "tool" ? c.slice(0, 1200) : c;
        return `${role}: ${body}${tc}`;
      })
      .join("\n")
      .slice(0, 6000);
  }

  /** 把模型输出解析为 TaskSummary（容忍 ```json 围栏与多余文字；失败则用原文当 overview） */
  private parseRoundSummary(
    raw: string,
    userQ: string,
    outcome: "done" | "cancelled" | "error" = "done",
  ): TaskSummary {
    const stats = this.computeRoundStats();
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const obj = JSON.parse(jsonMatch[0]);
        const overview =
          typeof obj.overview === "string" && obj.overview.trim()
            ? obj.overview.trim()
            : raw.trim().slice(0, 600);
        const sections = Array.isArray(obj.sections)
          ? obj.sections
              .filter((s: any) => s && (s.title || s.detail))
              .map((s: any) => ({
                severity: ["critical", "major", "minor", "ok"].includes(s.severity) ? s.severity : "ok",
                title: String(s.title || "要点"),
                detail: String(s.detail || ""),
              }))
          : [];
        // #31：解析「待你决策」决策项（结果报告第三段）
        const decisions = Array.isArray(obj.decisions)
          ? obj.decisions.map((d: any) => String(d)).filter((d: string) => d.trim())
          : [];
        // 一致性兜底：有 decisions 但 sections 缺「待你决策」→ 补一条，保证卡片两处口径一致
        if (
          decisions.length > 0 &&
          !sections.some((s: { title: string }) => /待你决策|待决策|需你决策/.test(s.title))
        ) {
          sections.push({ severity: "major", title: "待你决策", detail: decisions.join("；") });
        }
        return {
          overview,
          stats,
          sections: sections.length
            ? sections
            : [{ severity: "ok", title: "本轮完成", detail: overview }],
          decisions: decisions.length ? decisions : undefined,
          outcome,
        };
      } catch {
        /* 落到下方退化分支 */
      }
    }
    return {
      overview: raw.trim().slice(0, 800) || (userQ ? `已完成：${userQ}` : "本轮对话已完成"),
      stats,
      sections: [],
      outcome,
    };
  }

  /** 机械统计本轮工具调用次数（success/failed 难从消息精确判定，统一记 done，失败信息交由 LLM sections 表达） */
  private computeRoundStats(): TaskSummary["stats"] {
    const msgs = this.messages;
    let start = 0;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === "user") {
        start = i;
        break;
      }
    }
    let total = 0;
    for (const m of msgs.slice(start)) {
      if (m.role === "assistant" && (m as any).tool_calls?.length) {
        total += (m as any).tool_calls.length;
      }
    }
    return { total, done: total, failed: 0, skipped: 0 };
  }

  /** LLM 调用完全失败时的本地回退总结（#31：带上终态，取消/中断如实标注） */
  private buildLocalRoundSummary(
    userQ: string,
    outcome: "done" | "cancelled" | "error" = "done",
  ): TaskSummary {
    const stats = this.computeRoundStats();
    const prefix =
      outcome === "cancelled" ? "（已取消）" : outcome === "error" ? "（异常中断）" : "";
    const sections: TaskSummary["sections"] =
      stats.total > 0 ? [{ severity: "ok", title: "执行动作", detail: `共调用 ${stats.total} 次工具` }] : [];
    if (outcome === "cancelled") {
      sections.push({ severity: "minor", title: "本轮已取消", detail: "任务被用户中途取消，未跑完全部步骤。" });
    } else if (outcome === "error") {
      sections.push({ severity: "critical", title: "本轮异常中断", detail: "任务执行过程中出现错误，未能正常结束。" });
    }
    return {
      overview: `${prefix}${userQ ? `已完成本轮对话：${userQ}` : "本轮对话已完成。"}`,
      stats,
      sections,
      outcome,
    };
  }

  /**
   * 能力 B 轨迹：工具调用埋点（脱敏后下发）。
   * 在 run() / runStepReAct 的工具执行前后各调一次，统一产出 tool 类 trace。
   */
  private *yieldToolTrace(
    turn: number,
    stepId: string | null | undefined,
    toolName: string,
    params: Record<string, unknown>,
    result: { success: boolean; output?: string; error?: string },
    durationMs: number,
  ): Generator<AgentEvent> {
    yield this.buildTrace({
      turn,
      stepId: stepId ?? null,
      kind: "tool",
      toolName,
      params: this.filterCredentials(JSON.stringify(params)).slice(0, 4000),
      result: this.filterCredentials(JSON.stringify(result)).slice(0, 4000),
      success: result.success,
      durationMs,
    });
  }

  /**
   * 带超时保护的工具执行（run() 与 runStepReAct() 共用，§6 去重）。
   *
   * 用 `Promise.race` 包裹 `toolRegistry.execute`：工具在 `toolTimeout` 毫秒内未返回则 reject，
   * 由调用方 try/catch 降级为「工具失败」结果（避免 ReAct 循环被单个卡死工具无限阻塞）。
   *
   * @param toolName 工具名
   * @param params 工具参数
   * @returns 工具执行结果（成功/失败均含在 ToolResult 中）
   */
  private executeWithTimeout(
    toolName: string,
    params: Record<string, unknown>,
  ): Promise<ToolResult> {
    // P1 电路breaker：工具已熔断且在冷却期内 → 直接返回失败，避免反复踩同一个坏工具（如 API Key 错误导致每个 bash 都 401）。
    const trippedAt = this.circuitTrippedAt.get(toolName);
    if (trippedAt != null && Date.now() - trippedAt < this.circuitCooldownMs) {
      return Promise.resolve({
        success: false,
        output: "",
        error: `电路breaker 已熔断：工具「${toolName}」连续失败 ${this.circuitThreshold} 次，已暂时停用（冷却 ${Math.round(
          this.circuitCooldownMs / 1000,
        )}s）。请检查该工具配置（如 API Key / 网络连通性）或换用其他工具完成需求。`,
      } as ToolResult);
    }
    // §10.7 停滞告警:工具执行看门狗——超阈值(120s)无结果 → 发 stuck_warning（仅一次）
    if (this.stuckTimer) clearTimeout(this.stuckTimer);
    const STUCK_MS = 120_000;
    this.stuckTimer = setTimeout(() => {
      this.pendingStuckWarning = {
        stepId: this.currentStepId ?? undefined,
        stuckSeconds: Math.round(STUCK_MS / 1000),
        hint: `工具「${toolName}」已执行超过 120 秒无进展，可能卡死或阻塞。是否停止任务？`,
      };
    }, STUCK_MS);
    const execPromise = Promise.race([
      this.toolRegistry.execute(toolName, params, {
        workspacePath: this.workspacePath,
        sessionId: this.sessionId,
        provider: this.provider,
        model: this.model,
        onFileChanged: (path, operation, oldContent, newContent) => {
          this.pendingFileChanges.push({ path, operation, oldContent, newContent });
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error(`工具 ${toolName} 执行超时（${this.toolTimeout / 1000}s）`)),
          this.toolTimeout,
        ),
      ),
    ]);
    return execPromise
      .then(
        (result) => {
          // 成功 → 清零该工具失败计数并解除熔断；失败 → 累加并达阈值则熔断
          if (result && result.success === false) {
            this.registerToolFailure(toolName);
          } else {
            this.circuitFailures.set(toolName, 0);
            this.circuitTrippedAt.delete(toolName);
            this.didProduceAction = true;
          }
          return result;
        },
        (err) => {
          this.registerToolFailure(toolName);
          throw err;
        },
      )
      .finally(() => {
        if (this.stuckTimer) {
          clearTimeout(this.stuckTimer);
          this.stuckTimer = null;
        }
      });
  }

  /** P1 电路breaker：记录一次工具失败，连续失败达阈值则熔断（冷却期内直接拒绝）。 */
  private registerToolFailure(toolName: string): void {
    const n = (this.circuitFailures.get(toolName) || 0) + 1;
    this.circuitFailures.set(toolName, n);
    if (n >= this.circuitThreshold) {
      this.circuitTrippedAt.set(toolName, Date.now());
    }
  }

  /** P1 任务自检：粗略判断用户请求是否为「要做事」（写/改/创建/运行/修复等），用于 done 时结构自检。 */
  private looksLikeActionRequest(text: string): boolean {
    if (!text) return false;
    return /(写|改|创建|新建|删除|移除|运行|执行|修复|添加|实现|生成|修改|更新|配置|安装|重命名|移动|替换|重构|搭建|初始化|初始化项目)/.test(
      text,
    );
  }

  /**
   * 估算单次调用的 token 用量（≈4 字符/token），用于 Provider 未回传 usage 的兜底。
   *
   * 部分 OpenAI 兼容网关（如某些 qwen/聚合端点）会忽略 `stream_options.include_usage`，
   * 流式末块不带 usage，导致轨迹 token 恒为 0。此处按字符估算（与 §10.7 成本面板同口径）
   * 并标注 `estimated: true`，供轨迹明确区分「真实用量」与「估算用量」。
   *
   * @param promptMessages 本次发给模型的消息
   * @param completion 模型本轮的文本输出
   * @returns 估算用量；prompt 与 completion 均为 0 时返回 undefined
   */
  private estimateTokenUsage(
    promptMessages: Message[],
    completion: string,
  ): { prompt: number; completion: number; total: number; cache: number; estimated: true } | undefined {
    const prompt = Math.ceil(JSON.stringify(promptMessages).length / 4);
    const completionTokens = Math.ceil((completion || "").length / 4);
    if (prompt + completionTokens === 0) return undefined;
    return {
      prompt,
      completion: completionTokens,
      total: prompt + completionTokens,
      cache: 0,
      estimated: true,
    };
  }

  /**
   * 挂起当前执行，等待用户通过 `resolveInterrupt` 回传中断响应（HITL 中断-恢复，决策①，§4.6）。
   *
   * 返回 Promise 在用户响应到达时被 resolve；若超过 `interruptTimeoutMs`（断线/未响应），
   * 自动 reject 并清理，避免 generator 永久挂起（§6 中断生命周期）。
   *
   * @param interruptId 中断唯一 id（回传锚点）
   * @param stepId 锚定步骤（可选）
   * @returns 用户响应（confirm/choice/input）
   */
  private awaitInterrupt(
    interruptId: string,
    stepId?: string,
    event?: AgentEvent,
  ): Promise<InterruptResponse> {
    return new Promise<InterruptResponse>((resolve, reject) => {
      // §18.6.1 H1: 若已进入取消态,立即以「拒绝」解除挂起,避免 generator 永久挂起
      if (this.aborted) {
        resolve({ kind: "confirm", approved: false, reason: "已取消" });
        return;
      }
      this.pendingInterrupts.set(interruptId, { resolve, stepId, event });
      const timer = setTimeout(() => {
        if (this.pendingInterrupts.has(interruptId)) {
          this.pendingInterrupts.delete(interruptId);
          this.interruptTimers.delete(interruptId);
          reject(new Error(`中断 ${interruptId} 等待用户响应超时`));
        }
      }, this.interruptTimeoutMs);
      this.interruptTimers.set(interruptId, timer);
    });
  }

  /**
   * 解锁一个挂起的中断等待（由 Web 层收到 `interrupt_result` 后调用）。
   *
   * 解析响应并 resolve 对应 Promise，executePlan / runStepReAct 中的 `await this.awaitInterrupt(...)`
   * 随即继续，响应经 `renderResponse` 转写为对话消息回流 LLM（记忆回流，G9）。
   *
   * @param interruptId 中断唯一 id
   * @param resp 用户响应
   * @returns 是否成功解锁（id 不存在返回 false）
   */
  resolveInterrupt(interruptId: string, resp: InterruptResponse): boolean {
    const entry = this.pendingInterrupts.get(interruptId);
    if (!entry) return false;
    const timer = this.interruptTimers.get(interruptId);
    if (timer) {
      clearTimeout(timer);
      this.interruptTimers.delete(interruptId);
    }
    this.pendingInterrupts.delete(interruptId);
    entry.resolve(resp);
    return true;
  }

  /**
   * #24 实时注入（运行中指定发送）：把用户补充信息压入队列，主循环每轮开始处并入当前上下文，
   * 令 LLM 以更新后的上下文重新推理（而非简单放行）。复用 HITL 的「运行中干预」模式。
   *
   * @param content 用户补充文本
   * @returns 是否接受（仅当 agent 正在运行 main loop 时接受；空闲态返回 false，调用方应改为普通发送）
   */
  injectUserMessage(content: string): boolean {
    if (!content || !content.trim()) return false;
    if (!this.isRunning()) return false;
    this.pendingInjections.push(content);
    return true;
  }

  /**
   * 返回当前挂起的中断展示信息（用于 WS 重连/切会话后由后端补发，恢复 HITL 卡片，§S1）。
   * 若无挂起中断则返回 null。
   */
  getPendingInterrupt(): AgentEvent | null {
    for (const entry of this.pendingInterrupts.values()) {
      if (entry.event && entry.event.type === "interrupt") return entry.event;
    }
    return null;
  }

  /**
   * §L7：判断本 agent 当前是否处于「正在运行（未结束、未取消）」的主运行循环。
   * 用于 `/task-state` 快照，使前端在「run() 直接模式（无 plan、无挂起中断）的纯运行态」
   * 切回会话时也能重建 WS 订阅、实时接收流式事件刷新 UI。
   * 注意：挂起中断期间 this.state.status 仍保持 'acting'，因此本方法同时覆盖
   * 「运行中」与「挂起中断」两种未结束态（与 hasPendingInterrupt 取并集，无副作用）。
   */
  isRunning(): boolean {
    const s = this.state.status;
    return s === "thinking" || s === "acting";
  }

  /**
   * 记忆回流（G9，§4.6.2）：把用户对一次中断的响应转写为一条对话消息，
   * 写入 `this.messages`，使后续 LLM 调用以更新后的上下文重新推理（而非简单放行工具）。
   *
   * @param resp 用户响应
   * @param step 关联步骤（可选，仅用于 confirm 文案更具可读性）
   * @returns 转写后的用户消息文本
   */
  private renderResponse(resp: InterruptResponse, step?: PlanStep): string {
    switch (resp.kind) {
      case "confirm":
        return resp.approved
          ? `用户已授权执行${step ? `步骤「${step.description}」` : "该操作"}${resp.remember ? "（已记住，后续同类命令不再询问）" : ""}。`
          : `用户拒绝执行${step ? `步骤「${step.description}」` : "该操作"}${resp.reason ? `，原因：${resp.reason}` : ""}。`;
      case "choice":
        return `用户选择了选项：${resp.optionId}。`;
      case "input":
        // 凭证/密钥（mask）不回显明文，仅以占位提示回流
        return resp.text && resp.text.length > 0 ? resp.text : "[已填写凭证]";
      default:
        return "[用户已响应]";
    }
  }

  /**
   * 生成高危操作的影响说明（§4.8，配合 InterruptCard 红色/琥珀警示）。
   * 依据工具名 + 入参 + 风险等级推导「不可逆后果」，供工具级/步骤级 interrupt 透传。
   * 不依赖 bash-tool 内部判定，自包含以减少跨模块耦合。
   */
  private describeImpact(
    toolName: string,
    params: Record<string, unknown>,
    level: "safe" | "risky" | "dangerous",
  ): string | undefined {
    if (level === "safe") return undefined;
    const prefix = level === "dangerous" ? "⚠️ 高风险：" : "注意：";
    const cmd = typeof params.command === "string" ? params.command : "";
    const path =
      typeof params.path === "string"
        ? params.path
        : typeof params.filePath === "string"
          ? params.filePath
          : "";
    if (toolName === "bash" && cmd) {
      if (/\brm\s+-rf|\brm\s+-r\b|mkfs|dd\s+if=|\btruncate\b/.test(cmd))
        return prefix + `该命令可能不可逆地删除或破坏数据（${cmd.slice(0, 60)}）`;
      if (/\bgit\s+push\b.*--force/.test(cmd))
        return prefix + "git push --force 会覆盖远端历史，可能导致他人提交丢失";
      if (/\bchmod\b|\bchown\b/.test(cmd))
        return prefix + "该命令将修改文件权限/归属，可能影响系统或应用运行";
      return prefix + `即将在终端执行命令：${cmd.slice(0, 60)}${cmd.length > 60 ? "…" : ""}`;
    }
    if (toolName === "delete_file")
      return prefix + `将永久删除文件${path ? `（${path}）` : ""}，不可恢复`;
    if (
      (toolName === "write_file" || toolName === "edit_file") &&
      path &&
      /\.env|secret|credential|token|password/i.test(path)
    )
      return prefix + `将写入含密钥/凭证的文件（${path}），请确认不含明文敏感信息`;
    if (toolName === "write_file" || toolName === "edit_file")
      return prefix + `将修改你的工作区文件${path ? `（${path}）` : ""}`;
    return prefix + "此操作会修改你的工作区或执行外部命令";
  }

  /**
   * 统一 HITL 工具门（§4.6 / §4.8）：executePlan 与 run() 两路径共用，杜绝双份审批逻辑。
   *
   * 决策：全部下沉到 `resolveToolGate`（permission-policy.ts）统一裁决，本方法只负责
   * 「查信任缓存 → 发中断 → 等响应 → 记忆回流 → 写信任缓存」的执行编排。
   *  - 硬底线（dangerous）永远确认、永不缓存；
   *  - 四档预设决定 safe/risky 是否需确认（balanced 下写操作首确、可记住）；
   *  - supervision='full' / 'risky-only' 为正交加强，强制确认且不吃信任缓存；
   *  - 命中未过期信任缓存 → 跳过中断直接放行（§4.8.2 信任渐进）。
   *  - 用户拒绝 → 内部回填 tool 失败消息并 yield tool_end，返回 false（调用方 `continue` 跳过该 tool call），
   *    响应经记忆回流（G9）转写为对话消息，下一轮 LLM 以更新上下文重推理。
   *
   * @param toolName 待执行工具名（透传给中断卡标题与信任档案键）
   * @param params 工具入参（仅用于 describeImpact 推导高危影响说明，不修改）
   * @param normalizedLevel 归一化后的风险等级（safe/risky/dangerous；moderate 已在调用方归一为 risky）
   * @param needsApprove 工具自身声明的 requiresApproval（true 时无论风险等级都需确认）
   * @param stepId 锚定步骤 id（可选，用于前端把中断卡挂到对应步骤节点）
   * @param planId 所属计划 id（可选，用于前端锚定计划树）
   * @returns true=放行执行；false=已拒绝（内部已处理回填，调用方应跳过该 tool call）
   */
  /**
   * #33 ask_user 拦截：把「工具调用」转为 HITL 人机交互（用户结果录入）。
   *
   * 模型无法拍板时主动提问：有 options → `kind=choice`（可附自由录入）；否则 `kind=input`。
   * 用户回答经 renderResponse 转写后，既作为**工具结果**返回给 LLM，也写入消息历史（含 extraSink），
   * 使下一轮 LLM 以新信息继续推理。此处**不经过权限门**——它本身就是人机交互，不是「操作授权」。
   *
   * @param params 工具入参（question / options / allowCustom / inputType）
   * @param stepId 所属步骤（计划路径下有值）
   * @param planId 所属计划
   * @param extraSink contextComposer 模式下需同步写入的第二个消息数组
   * @returns 工具结果（output = 用户回答文本）
   */
  private async *handleAskUser(
    params: Record<string, unknown>,
    stepId?: string,
    planId?: string,
    extraSink?: Message[],
  ): AsyncGenerator<AgentEvent, ToolResult, unknown> {
    const question = String(params.question || "需要你的确认");
    const rawOptions = Array.isArray(params.options)
      ? (params.options as unknown[]).map((o) => String(o)).filter((s) => s.trim())
      : [];
    const allowCustom = params.allowCustom === undefined ? true : !!params.allowCustom;
    const mask = String(params.inputType || "text") === "password";
    const kind: InterruptKind = rawOptions.length > 0 ? "choice" : "input";
    const interruptId = `it_ask_${this.genId()}`;
    const interruptEvent: AgentEvent = {
      type: "interrupt",
      interruptId,
      stepId,
      planId,
      kind,
      title: "Agent 需要你的决定",
      message: question,
      options: kind === "choice" ? rawOptions.map((label, i) => ({ id: `opt_${i}`, label })) : undefined,
      allowCustom: kind === "choice" ? allowCustom : undefined,
      mask: kind === "input" ? mask : undefined,
      placeholder: kind === "input" ? "请输入" : undefined,
    };
    yield interruptEvent;

    let resp: InterruptResponse;
    try {
      resp = await this.awaitInterrupt(interruptId, stepId, interruptEvent);
    } catch {
      // 超时/断线：不永久挂起，以占位回答继续，交由 LLM 决定如何收场
      resp = { kind: "input", text: "[用户未在时限内回应]" };
    }
    const answer = this.renderResponse(resp);
    const reflow: Message = { role: "user", content: `[用户回答（ask_user）] ${answer}` };
    this.messages.push(reflow);
    if (extraSink) extraSink.push(reflow);
    return { success: true, output: answer };
  }

  private async *gateToolExecution(
    toolName: string,
    params: Record<string, unknown>,
    normalizedLevel: "safe" | "risky" | "dangerous",
    needsApprove: boolean,
    stepId?: string,
    planId?: string,
    /** 额外的消息接收槽（§复核修复）：contextComposer 模式下 activeMessages 与 this.messages 是两份数组，
     *  拒绝/响应需同步写入避免出现"LLM 看不到拒绝"的偏差；非 contextComposer 模式传 undefined 即可（二者同源） */
    extraSink?: Message[],
  ): AsyncGenerator<AgentEvent, boolean, unknown> {
    // 单一裁决点（§4.8）：四档预设 + supervision + 硬底线 + 各命令细项覆盖，避免判定逻辑散落两处
    const decision = resolveToolGate({
      preset: this.permissionPreset,
      supervision: this.supervision,
      riskClass: normalizedLevel,
      requiresApproval: needsApprove,
      override: this.toolOverrides[toolName],
    });
    if (!decision.needsConfirm) return true;
    // 已有未过期授权缓存 → 跳过中断、直接放行（仅 trustEligible 档位；硬底线/强监督不吃缓存）
    // 授权按「工具名+风险类」全局生效，故不传 sessionId（换会话/重启仍命中，不再反复询问）
    if (decision.trustEligible) {
      const mgr = getSessionManager();
      if (mgr?.getTrustGrant(toolName, normalizedLevel)) return true;
    }

    const interruptId = `it_tool_${toolName}_${this.genId()}`;
    const interruptEvent: AgentEvent = {
      type: "interrupt",
      interruptId,
      stepId,
      planId,
      kind: "confirm",
      title: `确认执行工具: ${toolName}`,
      message: `即将执行 ${toolName}${normalizedLevel !== "safe" ? `（风险等级：${normalizedLevel}）` : ""}，是否继续？`,
      riskLevel: normalizedLevel,
      impact: this.describeImpact(toolName, params, normalizedLevel),
      // 前端据此决定是否渲染「记住此授权」勾选框（cautious/strict/硬底线下不给假开关）
      allowRemember: decision.trustEligible,
    };
    yield interruptEvent;
    let resp: InterruptResponse;
    try {
      resp = await this.awaitInterrupt(interruptId, stepId, interruptEvent);
    } catch {
      // 超时/断线（§6 中断生命周期）：按拒绝处理，避免 generator 永久挂起
      resp = { kind: "confirm", approved: false, reason: "等待响应超时" };
    }
    // 记忆回流（G9）：把响应转写为对话消息，下一轮 LLM 以更新上下文重推理
    const reflowText = this.renderResponse(resp);
    this.messages.push({ role: "user", content: reflowText });
    if (extraSink) extraSink.push({ role: "user", content: reflowText });
    // 越用越理解用户（§4.7.2 ②，L3 补全）：工具级中断（run 直接模式 + 步骤内工具确认）的响应
    // 也沉淀为画像。executePlan 步骤级确认在 L1170 单独写入，此处不重复。
    this.recordUserProfile("interrupt_feedback", reflowText);
    if (resp.kind === "confirm" && !resp.approved) {
      // 用户拒绝：回填工具失败结果并跳过该 tool call，交由 LLM 重新决策
      const rejectMsg = {
        role: "tool" as const,
        tool_call_id: "",
        content: `错误: 用户拒绝执行工具 ${toolName}${resp.reason ? `：${resp.reason}` : ""}`,
      };
      this.messages.push(rejectMsg);
      if (extraSink) extraSink.push(rejectMsg);
      yield {
        type: "tool_end",
        toolCallId: "",
        toolName,
        result: { success: false, output: "", error: "用户拒绝执行" },
      } as AgentEvent;
      return false;
    }
    // 用户授权且勾选「记住」→ 写入信任档案（§4.8.2 信任渐进；仅 trustEligible 档位可保存）
    // 全局生效：session_id 列存 workspacePath 仅供审计，命中不依赖它
    if (decision.trustEligible && resp.kind === "confirm" && resp.approved && resp.remember) {
      getSessionManager()?.saveTrustGrant({
        sessionId: this.workspacePath,
        toolName,
        riskClass: normalizedLevel,
      });
    }
    return true;
  }

  /**
   * 检索增强注入（§4.7 G10 / 越用越理解用户）：
   * 在「计划生成前 / 每步开始前」把相关上下文以一条合成 user 消息注入 `this.messages`，
   * 使 LLM 能看到历史对话、跨会话用户画像、过往任务。复用 run() 经典模式的做法，
   * 不重建 system prompt，避免与 contextComposer 重复。
   *
   * 成本护栏（§4.7.2 ③）：仅在此一次性注入（不每 token 检索）；各检索失败均非致命。
   *
   * @param userText 当前用户问题/任务目标（作为检索 query）
   */
  private async injectRetrievalContext(userText: string): Promise<void> {
    if (!this.ragService) return;
    try {
      const parts: string[] = [];

      // ① 本会话历史对话召回（已存在的 searchConversation）
      const memResults = await this.ragService.searchConversation(this.sessionId, userText, 3);
      if (memResults.length > 0) {
        parts.push(
          "[Previous conversation context]\n" +
            memResults.map((m) => `[Memory turn=${m.turnId}] ${m.summary}`).join("\n"),
        );
      }

      // ② 跨会话用户画像（G1 规划推理 + 中断反馈沉淀，§4.7.2 ②）
      // 注：画像已统一在 run() 首轮注入 system prompt（§S2），此处仅作未注入时的兜底，避免重复注入
      if (!this.profileInjected) {
        let profileResults: Array<{ summary: string; score: number; kind: string }> = [];
        if (this.ragService) {
          try {
            profileResults = await this.ragService.searchUserProfile(userText, 3);
          } catch (err: any) {
            console.warn("[AgentLoop] searchUserProfile (vector) failed, falling back to structured:", err?.message || err);
          }
        }
        // 向量无结果时，用结构化表兜底（无 embedding 也能召回记忆）
        if (profileResults.length === 0) {
          profileResults = getSessionManager()
            .searchUserProfileEntries(userText, 3)
            .map((e) => ({ summary: e.text, score: e.score, kind: e.kind }));
        }
        if (profileResults.length > 0) {
          parts.push(
            "[User profile (learned from past sessions)]\n" +
              profileResults.map((p) => `- (${p.kind}) ${p.summary}`).join("\n"),
          );
        }
      }

      // ③ 过往任务步骤召回（双写集合，§4.7.2 ①）
      const taskResults = await this.ragService.searchTaskSteps(userText, 3);
      if (taskResults.length > 0) {
        parts.push("[Related past tasks]\n" + taskResults.map((t) => `- ${t.summary}`).join("\n"));
      }

      if (parts.length > 0) {
        this.messages.push({ role: "user", content: parts.join("\n\n") });
      }
    } catch {
      /* 检索失败非致命，降级为空上下文继续 */
    }
  }

  /**
   * 把一条用户画像写入跨会话 `user_profile` 集合（best-effort，不阻塞主流程）。
   * 来源：G1 规划推理、用户中断响应（拒绝/选择/补充）等（§4.7.2 ②）。
   *
   * @param kind 画像来源类别
   * @param text 待沉淀的画像文本
   */
  /**
   * 把一条行为/偏好写入跨会话用户画像（fire-and-forget，best-effort）。
   *
   * 由中断反馈（gateToolExecution）、偏好提炼（digestProfile）等节点调用，
   * 异步索引到 user_profile 向量集合；写入失败不影响主流程。
   *
   * @param kind 画像条目类型（preference / interrupt_feedback 等）
   * @param text 要记录的文本
   */
  private recordUserProfile(kind: UserProfileEntry["kind"], text: string): void {
    if (!text) return;
    const clean = text.trim();
    if (!clean) return;
    const entry = { kind, text: clean, sessionId: this.sessionId };
    // ① 结构化落库（记忆真相源，不依赖 embedding）：始终尝试，失败必须显式暴露
    try {
      getSessionManager().saveUserProfileEntry(entry);
    } catch (err) {
      console.error("[AgentLoop] saveUserProfileEntry (structured) failed:", err);
    }
    // ② 向量索引（语义检索增强，best-effort）：embedding 不可用时不再让记忆整体为空
    if (this.ragService) {
      this.ragService
        .indexUserProfile([{ kind, text: clean, sessionId: this.sessionId, timestamp: Date.now() }])
        .catch((err) => {
          console.warn(
            "[AgentLoop] indexUserProfile (vector) failed, structured copy retained:",
            err?.message || err,
          );
        });
    }
  }

  /**
   * §S2：对话完成后 best-effort 从本轮对话提炼用户偏好，沉淀到跨会话画像（"越用越懂用户"）。
   * 由 run() 在 done 时 `void` 调用（后台进行，不阻塞主流程）；带频率限制与去重，避免画像膨胀与 token 浪费。
   */
  private async digestProfile(): Promise<void> {
    try {
      // 频率限制：同一会话 30 秒内至多提炼一次，避免连续消息反复烧 LLM
      const now = Date.now();
      if (now - this.lastProfileDigestAt < 30 * 1000) return;
      this.lastProfileDigestAt = now;

      // 取最近若干条 user/assistant 消息作为提炼素材（控制 token）
      // §L2：剔除 injectRetrievalContext 注入的合成检索消息（[Previous conversation context] /
      // [User profile...] / [Related past tasks]），避免把召回噪声误提取为「偏好」。
      const SYNTH_PREFIXES = [
        "[Previous conversation context]",
        "[User profile",
        "[Related past tasks]",
      ];
      const recent = this.messages
        .slice(-6)
        .filter((m) => m.role === "user" || m.role === "assistant")
        .filter((m) => {
          if (m.role !== "user" || typeof m.content !== "string") return true;
          const head = m.content.trimStart();
          return !SYNTH_PREFIXES.some((p) => head.startsWith(p));
        });
      if (recent.length === 0) return;
      const transcript = recent
        .map(
          (m) =>
            `${m.role === "user" ? "User" : "Assistant"}: ${typeof m.content === "string" ? m.content : JSON.stringify(m.content)}`,
        )
        .join("\n");

      const prompt = buildPreferenceExtractPrompt(transcript);

      const result = await this.provider.chat([{ role: "user", content: prompt }], {
        model: this.model,
        maxTokens: 300,
      });
      let raw = "";
      for await (const chunk of result) {
        if (chunk.content) raw += chunk.content;
      }
      const match = raw.match(/\[[\s\S]*\]/);
      if (!match) return;
      const items = JSON.parse(match[0]) as Array<{ text?: string }>;
      for (const it of items) {
        const text = (it.text || "").trim();
        if (!text) continue;
        // 去重：与已有画像高度相似则跳过，避免画像膨胀
        try {
          const sim = await mainAgent.queryUserProfile(text, 1);
          if (sim.length > 0 && (sim[0].score || 0) > 0.9) continue;
        } catch {
          /* 检索失败不阻断写入 */
        }
        await mainAgent.recordUserBehavior("preference", text, this.sessionId);
      }
    } catch {
      /* 偏好提炼失败非致命，不影响主流程 */
    }
  }

  /**
   * 双写一条任务步骤到 `task_steps` 向量集合（best-effort）。
   * 与结构化落库（task_steps 表）形成双写，供后续会话召回（§4.7.2 ①）。
   */
  private recordTaskStep(planId: string, step: PlanStep, sessionId: string, status: string): void {
    if (!this.ragService) return;
    this.ragService
      .indexTaskStep([
        {
          planId,
          stepId: step.id,
          sessionId,
          title: step.description,
          description: step.expectedOutcome || step.description,
          status,
        },
      ])
      .catch(() => {
        /* 任务索引失败不影响主流程 */
      });
  }

  /**
   * 按计划逐步执行任务。
   * 每个步骤内运行独立的 ReAct 子循环，失败时重试+换方式。
   */
  async *executePlan(userMessage: string, plan: ExecutionPlan): AsyncGenerator<AgentEvent> {
    // §18.6.1 H1: 每次运行重置取消状态
    this.aborted = false;
    this.abortController = new AbortController();
    // §10.7 成本透明:每次运行（run/executePlan）重置累计，使 cost_update 反映「本次任务」消耗，
    // 而非 AgentLoop 实例（跨任务复用时）的终身累计；配合后端增量累加得到准确的会话总成本。
    this.costInputChars = 0;
    this.costOutputChars = 0;

    const maxStepTurns = 8;
    const maxRetries = 3;
    const maxAlternativeRetries = 1;
    const completedStepSummaries: Array<{ title: string; summary: string }> = [];

    // 1. 确保初始化（与 run() 共用，见 ensureInitialized）：system prompt + 项目规则 + MCP/RAG 工具 + 历史注入
    await this.ensureInitialized();

    // 检索增强（§4.7 G10）：计划执行前注入历史对话 / 跨会话用户画像 / 过往任务，
    // 使 agent 越用越理解用户（executePlan 此前完全不检索，是「不理解用户」的根因）。
    await this.injectRetrievalContext(userMessage);

    this.lastUserMessage = userMessage;
    this.currentUserQuestion = userMessage;
    this.state = { ...this.state, turns: 1, status: "thinking" };

    // Issue A：与 run() 一致，按「会话级轮次」自增（executePlan 是计划模式主路径，
    // 此前未更新 currentSessionTurn/sessionTurns → 所有计划模式 trace 的 round 恒为 1，
    // 导致每轮计划任务都被归并到同一个组头）。实例级 turnCounter 同步自增以保持日志口径一致。
    this.turnCounter++;
    const planSessionTurn = (this.sessionTurns.get(this.sessionId) ?? 0) + 1;
    this.sessionTurns.set(this.sessionId, planSessionTurn);
    this.currentSessionTurn = planSessionTurn;

    // Emit task_plan event with only UI-relevant fields
    yield {
      type: "task_plan",
      planId: plan.id,
      steps: plan.steps.map((s) => ({
        id: s.id,
        index: s.index,
        title: s.description,
        description: s.expectedOutcome,
        safety: s.safety,
        complexity: s.complexity,
        dependencies: s.dependencies,
        // P1-2 嵌套元数据：供前端按 depth/path 递归渲染折叠面板
        parentStepId: s.parentStepId ?? null,
        depth: s.depth ?? 0,
        path: s.path ?? "",
      })),
    };

    // 2. 逐步执行（支持依赖排序：未满足依赖的步骤移到队尾）
    // HITL 中断裁决器（决策①下沉 core）：复用 AutoConfirmGate，按 supervision 判定步骤是否需确认。
    // autoConfirm 不再硬编码，改为由用户选择的权限档位映射而来（§4.8.1 四档杠杆真正生效）。
    const confirmGate = new AutoConfirmGate(
      {
        mode: "plan",
        autoConfirm: presetToAutoConfirm(this.permissionPreset),
        interrupt: { enabled: true, atAnyStep: true },
        evaluate: { autoSuggest: false, maxIterations: 3 },
      },
      this.supervision,
    );
    let skippedInRow = 0;
    for (let i = 0; i < plan.steps.length; i++) {
      const step = plan.steps[i];

      if (step.dependencies?.length) {
        const completed = step.dependencies.filter(
          (depId) => plan.steps.find((s) => s.id === depId)?.status === "completed",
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

      // === HITL 步骤级中断-恢复（决策①，§4.6）===
      // 用 AutoConfirmGate 判定该步是否需确认：supervision='step' 每步确认、'risky-only' 仅危险、'full' 每步+工具级。
      // 危险步骤（硬底线 CONFIRM）无论档位都中断。首个 interrupt 即同时承担「计划级确认」，
      // 替代已移除的 Web 前置 task_plan_confirm 门。
      const needsStepConfirm = confirmGate.shouldInterruptPlanStep(step, this.supervision);
      if (needsStepConfirm) {
        const interruptId = `it_${plan.id}_${step.id}_${this.genId()}`;
        const stepImpact =
          step.safety === "safe"
            ? undefined
            : `${step.safety === "dangerous" ? "⚠️ 高风险：" : "注意："}执行步骤「${step.description}」将运行工具并可能修改你的工作区/数据，请确认后果。`;
        const interruptEvent: AgentEvent = {
          type: "interrupt",
          interruptId,
          stepId: step.id,
          planId: plan.id,
          kind: "confirm",
          title: `执行步骤 ${i + 1}: ${step.description}`,
          message: step.expectedOutcome || step.description,
          riskLevel: step.safety,
          impact: stepImpact,
        };
        yield interruptEvent;
        let resp: InterruptResponse;
        try {
          resp = await this.awaitInterrupt(interruptId, step.id, interruptEvent);
        } catch {
          // 超时/断线（§6 中断生命周期）：按拒绝处理，避免 generator 永久挂起
          resp = { kind: "confirm", approved: false, reason: "等待响应超时" };
        }
        // 记忆回流（G9）：把响应转写为对话消息，下一轮 LLM 以更新上下文重新推理（而非简单放行工具）
        const responseText = this.renderResponse(resp, step);
        this.messages.push({ role: "user", content: responseText });
        // 越用越理解用户（§4.7.2 ②）：用户的中断响应（拒绝/选择/补充）沉淀为跨会话画像
        this.recordUserProfile("interrupt_feedback", responseText);
        // 用户拒绝执行：标记该步及后续为跳过并暂停，交回用户；拒绝已回流 LLM，用户后续可重新描述
        if (resp.kind === "confirm" && !resp.approved) {
          step.status = "skipped";
          yield {
            type: "task_step",
            planId: plan.id,
            stepId: step.id,
            stepIndex: i,
            status: "skipped",
            detail: `用户拒绝执行: ${resp.reason || "未提供原因"}`,
          };
          for (let j = i + 1; j < plan.steps.length; j++) {
            const remaining = plan.steps[j];
            remaining.status = "skipped";
            yield {
              type: "task_step",
              planId: plan.id,
              stepId: remaining.id,
              stepIndex: j,
              status: "skipped",
              detail: "用户拒绝前序步骤，计划已暂停",
            };
          }
          yield {
            type: "task_pause",
            planId: plan.id,
            stepId: step.id,
            reason: "user_declined",
            message: resp.reason || "用户拒绝执行该步骤",
          };
          this.state = { ...this.state, status: "paused" };
          return;
        }
      }

      yield {
        type: "task_step",
        planId: plan.id,
        stepId: step.id,
        stepIndex: i,
        status: "running",
      };

      let success = false;
      let lastError = "";

      // Phase 1: 同方式重试
      for (let attempt = 0; attempt < maxRetries && !success; attempt++) {
        // §18.6.1 H1: 用户在步骤流式期间取消 → 立即终止整个计划，不再进入下一步/重试
        if (this.aborted) {
          // 记忆补漏：计划被取消时 executePlan 会直接 return（不产 task_done），
          // 原先这里完全不写会话记忆 → 计划模式「记忆恒 0」。此处补索引。
          await this.indexTurnMemory(completedStepSummaries.map((s) => s.summary).join("\n"));
          return;
        }
        const msgCountBefore = this.messages.length;
        try {
          const iter = this.runStepReAct(
            userMessage,
            step,
            i,
            plan.steps.length,
            maxStepTurns,
            false,
            plan.id,
          );
          let iterResult = await iter.next();
          while (!iterResult.done) {
            yield iterResult.value;
            iterResult = await iter.next();
          }
          // 子步已因取消而 yield 过 done(cancelled) 并 return；此处直接终止计划，避免把取消误判为成功
          if (this.aborted) {
          // 记忆补漏：计划被取消时 executePlan 会直接 return（不产 task_done），
          // 原先这里完全不写会话记忆 → 计划模式「记忆恒 0」。此处补索引。
          await this.indexTurnMemory(completedStepSummaries.map((s) => s.summary).join("\n"));
          return;
        }
          success = true;
          step.status = "completed";
          const runResult = iterResult.value as { summary: string; output: string };
          completedStepSummaries.push({ title: step.description, summary: runResult.summary });
          yield {
            type: "task_step",
            planId: plan.id,
            stepId: step.id,
            stepIndex: i,
            status: "completed",
            detail: attempt > 0 ? `第 ${attempt + 1} 次重试后成功` : undefined,
            result: runResult.summary,
            retryCount: attempt,
          };
        } catch (err) {
          this.messages = this.messages.slice(0, msgCountBefore);
          lastError = err instanceof Error ? err.message : String(err);
          if (attempt < maxRetries - 1) {
            yield {
              type: "task_step",
              planId: plan.id,
              stepId: step.id,
              stepIndex: i,
              status: "running",
              detail: `第 ${attempt + 1} 次重试: ${lastError}`,
              retryCount: attempt + 1,
            };
          }
        }
      }

      // Phase 2: 换方式重试（取消时同样跳过，避免计划被「换方式」续跑）
      if (!success && !this.aborted) {
        for (let altAttempt = 0; altAttempt < maxAlternativeRetries; altAttempt++) {
          const msgCountBefore = this.messages.length;
          try {
            const iter = this.runStepReAct(
              userMessage,
              step,
              i,
              plan.steps.length,
              maxStepTurns,
              true,
              plan.id,
            );
            let iterResult = await iter.next();
            while (!iterResult.done) {
              yield iterResult.value;
              iterResult = await iter.next();
            }
            success = true;
            step.status = "completed";
            const runResult = iterResult.value as { summary: string; output: string };
            completedStepSummaries.push({ title: step.description, summary: runResult.summary });
            yield {
              type: "task_step",
              planId: plan.id,
              stepId: step.id,
              stepIndex: i,
              status: "completed",
              detail: "(换方式后成功)",
              result: runResult.summary,
              retryCount: maxRetries + altAttempt,
            };
            break;
          } catch (err) {
            this.messages = this.messages.slice(0, msgCountBefore);
            lastError = err instanceof Error ? err.message : String(err);
          }
        }
      }

      // 双写（§4.7.2 ①）：步骤成功完成后派生嵌入写入 zvec task_steps 集合，供后续会话召回「用户做过什么」
      if (success) {
        this.recordTaskStep(plan.id, step, this.sessionId, "completed");
      }

      // Phase 3: 彻底失败 — 标记剩余步骤为 skipped
      if (!success) {
        step.status = "failed";
        yield {
          type: "task_step",
          planId: plan.id,
          stepId: step.id,
          stepIndex: i,
          status: "failed",
          detail: `步骤失败: ${lastError}\n\n已尝试 ${maxRetries} 次同方式重试 + ${maxAlternativeRetries} 次替代方式。`,
          retryCount: maxRetries,
        };
        // #113 计划动态调整：步骤失败后，将尚未执行的剩余步骤作为「调整后计划」下发，
        // 前端据此合并刷新任务面板（plan_resplit 事件），让用户看到计划已根据实际执行情况重排。
        const remainingSteps = plan.steps.slice(i + 1);
        if (remainingSteps.length > 0) {
          yield {
            type: "plan_resplit",
            planId: plan.id,
            reason: "步骤失败后已重新评估剩余步骤",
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
              path: s.path ?? "",
            })),
          };
        }
        yield {
          type: "task_pause",
          planId: plan.id,
          stepId: step.id,
          reason: "step_failed_exhausted",
          message: lastError,
        };
        for (let j = i + 1; j < plan.steps.length; j++) {
          const remaining = plan.steps[j];
          remaining.status = "skipped";
          yield {
            type: "task_step",
            planId: plan.id,
            stepId: remaining.id,
            stepIndex: j,
            status: "skipped",
            detail: "前置步骤失败，跳过此步骤",
          };
        }
        this.state = { ...this.state, status: "error" };
        // 记忆补漏：计划失败收尾也要索引本轮（executePlan 原先完全不写会话记忆 → 计划模式记忆恒 0）
        await this.indexTurnMemory(completedStepSummaries.map((s) => s.summary).join("\n"));
        yield { type: "task_done", planId: plan.id, status: "failed" };
        return;
      }
    }

    // 3. 全部完成
    // 记忆补漏：计划全部完成同样写入会话记忆（否则下一轮检索不到本轮内容 → 记忆恒 0）
    await this.indexTurnMemory(completedStepSummaries.map((s) => s.summary).join("\n"));
    yield {
      type: "task_done",
      planId: plan.id,
      status: "completed",
      summary: this.buildTaskCompletionSummary(userMessage, completedStepSummaries),
    };
    // §S2：规划任务完成后 best-effort 提炼并沉淀用户偏好（后台进行，不阻塞主流程）
    // 与 run() 路径一致，使「走计划」的任务也能自动积累记忆。
    void this.digestProfile();
    this.state = { ...this.state, status: "done" };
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
    const trimmedUserMessage = userMessage.trim().replace(/\s+/g, " ");
    const goalLine = trimmedUserMessage
      ? `目标: ${trimmedUserMessage.slice(0, 80)}`
      : "目标: 已按计划完成本次任务";
    const keyResults = completedStepSummaries
      .map((step, index) => `- 结果 ${index + 1}: ${step.summary.trim() || step.title}`)
      .slice(0, 3)
      .join("\n");
    const extraCount = Math.max(completedStepSummaries.length - 3, 0);
    const extraLine = extraCount > 0 ? `\n- 其余 ${extraCount} 个步骤已完成并记录在步骤面板中` : "";

    return [
      "任务已按拆分计划执行完成。",
      goalLine,
      completedStepSummaries.length > 0 ? `\n关键结果:\n${keyResults}${extraLine}` : "",
      "\n你可以直接验证当前结果，若需要我可以继续处理后续调整。",
    ]
      .filter(Boolean)
      .join("\n");
  }

  /**
   * 执行单个步骤的 ReAct 子循环（executePlan 每步调用一次）。
   *
   * 共享 AgentLoop 的工具注册表、LLM provider、messages 历史；作为异步生成器逐块
   * yield AgentEvent，实现流式输出。每个步骤独立跑一个 mini-ReAct，失败时由 executePlan
   * 触发「同方式重试 / 换方式重试」（见 useAlternative）。
   *
   * @param userMessage 原始用户任务（仅首步作为 user 消息注入，其余步注入步骤指引）
   * @param step 当前计划步骤（含描述/预期成果/安全等级）
   * @param stepIndex 步骤序号（0 起），用于构造步骤级 system 提示与进度文案
   * @param totalSteps 计划总步数，用于「步骤 N/总步数」展示
   * @param maxTurns 本步骤内最大推理轮次上限（防止单个步骤死循环）
   * @param useAlternative 是否进入「换方式重试」模式（true 时追加 altHint 让 LLM 换工具/思路）
   * @param planId 所属计划 id（透传给工具级 HITL 中断，便于前端锚定到计划树）
   * @returns 本步骤的结构化产出：summary 摘要（用于任务完成报告）+ output 完整输出
   */
  private async *runStepReAct(
    userMessage: string,
    step: PlanStep,
    stepIndex: number,
    totalSteps: number,
    maxTurns: number,
    useAlternative: boolean,
    planId?: string,
  ): AsyncGenerator<AgentEvent, { summary: string; output: string }> {
    // §18.6.1 H1: 取消状态由父级 executePlan() 持有（其开头已重置 aborted/abortController），
    // 此处【不可】再重置，否则用户在某步流式期间点取消后，下一步 runStepReAct 会把 aborted 清回 false，
    // 导致「取消无效、计划继续跑完」。步骤内流式循环已读取 this.aborted 并透传 signal 响应取消。

    const altHint = useAlternative
      ? "之前的方式未能完成此步骤。请使用完全不同的方法或工具来达成目标。"
      : "";
    const stepCtx = {
      role: "system" as const,
      content: [
        `你正在执行任务步骤 ${stepIndex + 1}/${totalSteps}: "${step.description}"`,
        `预期成果: ${step.expectedOutcome || "完成此步骤"}`,
        `请专注完成此步骤，不要做与该步骤无关的操作。`,
        ``,
        `执行规范:`,
        `- 如果该步骤需要拆分为多个子任务，请使用 **步骤: 子任务描述** 格式标注每个子任务的开始（例如："**步骤: 查看项目结构**"）`,
        `- 每个子任务完成后，输出该子任务的简要结果`,
        `- 该步骤全部完成后，输出步骤完成摘要，格式为: "步骤 ${stepIndex + 1} 完成。摘要: ..."`,
        altHint,
      ]
        .filter(Boolean)
        .join("\n"),
    };

    // 将步骤聚焦指令并入 user 消息（§复核修复：避免反复 push system 角色消息造成多 system 堆积，
    // 且部分 provider 只认首条 system 会使"聚焦本步"指令失效；并入 user 可被所有 provider 正常接收）
    const stepFocus = stepCtx.content;
    if (stepIndex === 0) {
      this.messages.push({ role: "user", content: `${stepFocus}\n\n${userMessage}` });
    } else {
      this.messages.push({
        role: "user",
        content: `继续执行步骤 ${stepIndex + 1}: "${step.description}"。\n${step.expectedOutcome ? `目标: ${step.expectedOutcome}` : ""}\n\n${stepFocus}`,
      });
    }

    // L2（§18.6.10）：步骤级深度思考锚点——把本步目标/预期成果作为一条 phase='step' 的 thinking 事件下发，
    // 前端据此将推理归到对应步骤节点（taskStore.setThinking(phase, content, stepId)），
    // 解决「步骤思考无 stepId 归不到对应节点」的问题。plan 阶段 thinking 由 Web 在 planner 后合成。
    yield {
      type: "thinking",
      phase: "step",
      stepId: step.id,
      planId,
      content: `步骤 ${stepIndex + 1} 目标：${step.description}${step.expectedOutcome ? `\n预期成果：${step.expectedOutcome}` : ""}`,
    } as AgentEvent;

    let finalOutput = "";
    this.currentStepId = step.id;

    for (let turn = 0; turn < maxTurns; turn++) {
      // #24 实时注入：把运行中用户补充的信息并入当前上下文，令 LLM 重新推理（场景1 补充/纠错）。
      // executePlan 子循环同样消费 pendingInjections（与 run() 主循环一致）。
      if (this.pendingInjections.length > 0) {
        const injections = this.pendingInjections;
        this.pendingInjections = [];
        for (const inj of injections) {
          const userMsg: Message = { role: "user", content: `[用户中途补充] ${inj}` };
          this.messages.push(userMsg);
          yield { type: "injection", content: inj } as AgentEvent;
        }
      }

      const tools = this.toolRegistry.getDefinitions();
      let fullContent = "";
      let finalToolCalls: ToolCall[] = [];

      // §10.7 成本透明:累计输入字符
      this.costInputChars += JSON.stringify(this.messages).length;

      // ===== 能力 B 轨迹埋点：context + llm_request（计划模式子循环每轮一次，脱敏后下发，§6.1）=====
      this.traceTurnSeq++;
      const traceTurn = this.traceTurnSeq;
      const stepSysPrompt =
        typeof this.messages[0]?.content === "string" ? this.messages[0].content : "";
      const stepRecentMsgs = this.messages.filter((m) => m.role !== "system");
      yield this.buildTrace({
        turn: traceTurn,
        stepId: step.id,
        kind: "context",
        systemPromptPreview: this.filterCredentials(stepSysPrompt.slice(0, 2000)),
        memoryCount: this.lastContextBreakdown ? (this.lastContextBreakdown.memoryItems ?? this.lastContextBreakdown.memoryTurns ?? 0) : 0,
        recentCount: stepRecentMsgs.length,
        tokenBreakdown: this.lastContextBreakdown
          ? {
              recentMessages: this.lastContextBreakdown.recentMessages ?? 0,
              memoryTurns: this.lastContextBreakdown.memoryTurns ?? 0,
              systemPrompt: this.lastContextBreakdown.systemPrompt ?? 0,
              topicSummaries: this.lastContextBreakdown.topicSummaries ?? 0,
              currentMessage: this.lastContextBreakdown.currentMessage ?? 0,
              total: this.lastContextBreakdown.total ?? 0,
            }
          : undefined,
      });
      yield this.buildTrace({
        turn: traceTurn,
        stepId: step.id,
        kind: "llm_request",
        model: this.model,
        toolsCount: tools.length,
        promptPreview: this.filterCredentials(JSON.stringify(this.messages).slice(0, 2000)),
      });
      let turnUsage: { promptTokens?: number; completionTokens?: number; cacheReadTokens?: number } | undefined;

      try {
        for await (const chunk of this.retryChat(
          this.messages,
          tools.length > 0 ? tools : undefined,
          3,
          this.abortController?.signal,
        )) {
          if (chunk.content) {
            fullContent += chunk.content;
            yield { type: "text", content: this.filterCredentials(chunk.content) };
          }
          if (chunk.toolCalls && chunk.toolCalls.length > 0) {
            finalToolCalls = chunk.toolCalls;
          }
          // §10.7 成本透明:若 Provider 返回真实用量则采用（优先于估算）
          if (chunk.usage) {
            turnUsage = chunk.usage;
          }
          // §18.6.1 H1: 流式期间取消立即结束本步
          if (this.aborted) break;
        }
      } catch (error: unknown) {
        const errMsg = error instanceof Error ? error.message : String(error);
        // 能力 B 轨迹：计划模式步骤内 LLM 调用失败（如 API 访问被拒绝）也要留痕，
        // 否则该步轨迹只有 context + llm_request、缺响应，右栏会「缺少了一个」。
        // 保留原行为：错误继续向上冒泡，由 executePlan catch 标记步骤失败并发 task_pause。
        yield this.buildTrace({
          turn: traceTurn,
          stepId: step.id,
          kind: "llm_response",
          finishReason: "error",
          error: this.filterCredentials(errMsg),
        });
        throw error;
      }
      if (this.aborted) {
        yield { type: "done", cancelled: true } as AgentEvent;
        return { summary: "", output: "" };
      }

      // ===== 能力 B 轨迹埋点：llm_response（含单次 tokenUsage，层1，§6.1）=====
      const stepFinishReason =
        finalToolCalls.length > 0 ? "tool_calls" : fullContent ? "stop" : "length";
      yield this.buildTrace({
        turn: traceTurn,
        stepId: step.id,
        kind: "llm_response",
        finishReason: stepFinishReason,
        toolCallsCount: finalToolCalls.length,
        completionPreview: this.buildResponsePreview(fullContent, finalToolCalls),
        tokenUsage: turnUsage
          ? {
              prompt: turnUsage.promptTokens ?? 0,
              completion: turnUsage.completionTokens ?? 0,
              total: (turnUsage.promptTokens ?? 0) + (turnUsage.completionTokens ?? 0),
              cache: turnUsage.cacheReadTokens ?? 0,
            }
          : this.estimateTokenUsage(this.messages, fullContent),
      });

      if (finalToolCalls.length === 0) {
        if (!fullContent) {
          this.messages.push({ role: "assistant", content: "无法继续，请检查步骤描述。" });
          continue;
        }

        const shouldRetryWithTools = detectManualInstruction(fullContent, this.lastUserMessage);
        if (shouldRetryWithTools) {
          this.messages.push({ role: "assistant", content: fullContent });
          this.messages.push({
            role: "user",
            content:
              "请直接使用 write_file/edit_file 工具完成当前步骤，不要停留在口头说明。请立即执行工具调用并产出结果。",
          });
          continue;
        }

        this.messages.push({ role: "assistant", content: fullContent });
        finalOutput = fullContent;
        return {
          summary: this.filterCredentials(fullContent.slice(0, 200)),
          output: this.filterCredentials(fullContent),
        };
      }

      this.messages.push({
        role: "assistant",
        content: fullContent || "",
        tool_calls: finalToolCalls,
      });

      for (const tc of finalToolCalls) {
        const toolName = tc.function.name;
        let params: Record<string, unknown>;
        try {
          params = JSON.parse(tc.function.arguments);
        } catch {
          params = {};
        }

        // #33 ask_user：计划步骤内模型主动向用户提问 → 转为 choice/input 中断并等待回答，回答作为工具结果回灌
        if (toolName === "ask_user") {
          const askResult = yield* this.handleAskUser(params, step.id, planId, undefined);
          yield { type: "tool_end", toolCallId: tc.id, toolName, result: askResult };
          this.messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: askResult.success ? (askResult.output || "") : `错误: ${askResult.error}`,
          });
          continue;
        }

        const tool = this.toolRegistry.get(toolName);
        const safeLevel = tool?.riskLevel || "safe";
        const needsApprove = tool?.requiresApproval || false;

        yield {
          type: "tool_start",
          toolCallId: tc.id,
          toolName,
          params,
          riskLevel: safeLevel,
          requiresApproval: needsApprove,
        };

        // === HITL 工具级中断-恢复（§4.6 / §4.8）===
        // supervision='full'：每个工具调用前都确认；危险工具（硬底线 CONFIRM）/requiresApproval 默认中断；
        // 'risky-only'：risky 级工具也中断。拒绝则作为工具失败结果回填并跳过该 tool call（记忆回流，G9）。
        // 注意：工具 riskLevel 用 RiskLevel('moderate')，计划步骤用 'risky'——此处归一化 moderate→risky（§4.8.3 类型统一方向）。
        const normalizedLevel: "safe" | "risky" | "dangerous" =
          safeLevel === "moderate" ? "risky" : (safeLevel as "safe" | "risky" | "dangerous");
        // 统一 HITL 工具门（§4.6/§4.8）：supervision 粒度 + 信任渐进 + 记忆回流；
        // 拒绝则内部已回填 tool 失败消息并 yield tool_end，返回 false → 跳过该 tool call。
        const proceed = yield* this.gateToolExecution(
          toolName,
          params,
          normalizedLevel,
          needsApprove,
          step.id,
          planId,
        );
        if (!proceed) continue;

        let toolResult: ToolResult;
        const toolStart = Date.now();
        try {
          toolResult = await this.executeWithTimeout(toolName, params);
        } catch (timeoutErr: unknown) {
          const msg = timeoutErr instanceof Error ? timeoutErr.message : String(timeoutErr);
          toolResult = { success: false, output: "", error: msg };
        }

        finalOutput = toolResult.output;

        this.messages.push({
          role: "tool" as const,
          tool_call_id: tc.id,
          content: toolResult.success ? toolResult.output : `错误: ${toolResult.error}`,
        });

        yield {
          type: "tool_end",
          toolCallId: tc.id,
          toolName,
          result: toolResult,
        };
        // 能力 B 轨迹埋点：tool（脱敏 + 耗时）
        yield* this.yieldToolTrace(traceTurn, step.id, toolName, params, toolResult, Date.now() - toolStart);

        // §6.3/§6.10:文件改动 → file_changed（带 unified diff）
        if (this.pendingFileChanges.length) {
          for (const fc of this.pendingFileChanges) {
            const diffResult = unifiedDiff(fc.oldContent, fc.newContent);
            yield {
              type: "file_changed",
              path: fc.path,
              operation: fc.operation,
              oldContent: fc.oldContent,
              newContent: fc.newContent,
              diff: diffToUnifiedText(diffResult),
              additions: diffResult.additions,
              deletions: diffResult.deletions,
            } as AgentEvent;
          }
          this.pendingFileChanges = [];
        }
        // §10.7 停滞告警
        if (this.pendingStuckWarning) {
          yield { type: "stuck_warning", ...this.pendingStuckWarning } as AgentEvent;
          this.pendingStuckWarning = null;
        }
        // §10.7 成本透明
        yield this.buildCostUpdate();
      }
    }

    return {
      summary: this.filterCredentials(finalOutput.slice(0, 200)) || `步骤 ${stepIndex + 1} 完成`,
      output: this.filterCredentials(finalOutput),
    };
  }

  clearHistory(): void {
    const systemMsg = this.messages.find((m) => m.role === "system");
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
