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

import { sanitizeToolConversation } from "../llm/tool-message-sanitizer";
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
  InterruptQuestion,
  AskResolvedItem,
  ToolCallRecord,
} from "../types";
import type { ToolRegistry } from "../tools/tool-registry";
import { getToolMeta } from "../tools/tool-meta";
import { subagentManager } from "./subagent-manager";
import type { SubagentTask, SubagentResult } from "./subagent-types";
import { buildSystemPrompt } from "../prompts/system-prompt";
import { buildPreferenceExtractPrompt } from "../prompts/agent-prompt";
import { DEFAULT_CONFIG } from "../config/default-config";
import { ProjectContextManager, type MofangrcConfig } from "../context/project-context";
import { logOperation, addAllowedCommand, addAllowedPath } from "../security/security-manager";
import { guardBashCommand } from "../security/bash-path-guard";
import { ThinkTagSplitter } from "../utils/think-tag-splitter";
import { WorkspaceAuthorizer } from "../security/workspace-auth";
import { McpManager, getSharedMcpManager } from "../mcp/mcp-manager";
import { recordDirectoryRound, renderDirectoryProfileForPrompt } from "./directory-profile";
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

// #154 真修复：8192 是「38 个工具定义 + system prompt 占满预算、历史被裁空 → Agent 每轮失忆空转」的元凶
// （2026-10-15 14:49 轮实证：30 轮撞 maxTurns，正文退化为 15 句拼接开场白）。与前端 #154 sanity 下限
// （32768）对齐作为兜底下限；正常路径预算由前端按模型有效窗口×90% 求出后随请求下发。
const DEFAULT_MAX_CONTEXT_TOKENS = 32768;

/** #163：HITL 中断等待的默认上限（毫秒）——仅在未配置时生效，可由 config 覆盖 */
const DEFAULT_INTERRUPT_TIMEOUT_MS = 10 * 60 * 1000;
/**
 * #246（扫描 P0-3/P0-4）：action=wait 的「硬上限」（毫秒，默认 30 分钟）。
 * wait 语义是「用户不回答就一直等」，但无上限时一旦页面刷新且用户不回来，
 * core 的 awaitInterrupt Promise 永久 pending、agent 实例与 runPromises 永久占用，
 * 该会话再也无法开新任务。30 分钟远长于正常 HITL 决策时间，不破坏「慢慢决定」体验，
 * 同时给出确定的止损点。可由 config.interruptHardTimeoutMs 覆盖。
 */
const DEFAULT_INTERRUPT_HARD_TIMEOUT_MS = 30 * 60 * 1000;
/**
 * #263（二次审查 P2-4）：setTimeout 的有效上限（Node 为 2^31-1 ms ≈ 24.8 天）。
 * 传入 Infinity 或超大值会被 Node 钳到 ~1ms，导致 HITL 授权卡刚显示就超时（等于形同虚设）。
 * 这里把配置值钳到该上限，语义仍是「几乎无限等待」，但不会触发 setTimeout 的整数溢出回退。
 */
const MAX_TIMER_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * #189：连续多少轮「无文件改动 + 无新的成功工具」判定为空转并强制收尾。
 *
 * maxTurns 默认改为 0（不限制）后，这是唯一的自动止损（熔断只抓「同一工具连续失败」，
 * 抓不住「换工具轮流失败」和「反复执行同一命令成功却没产出」）。
 * 阈值取 6：一次失败重试（3 次）+ 正常「读-改-验」的余量，误杀概率低。
 */
const MAX_NO_PROGRESS_TURNS = 6;

/**
 * #163：中断等待超时后的处理方式。
 * - `decline`（默认，保持旧行为）：超时按「用户拒绝」处理；
 * - `pause_only`：超时只暂停计划，不把该步骤判为拒绝，用户回来可继续；
 * - `wait`：等同永不超时，一直挂起等待用户决定。
 */
export type InterruptTimeoutAction = "decline" | "pause_only" | "wait";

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
  /** 思考强度档位（OpenAI 兼容 reasoning_effort）：模型声明了档位且用户选定后下发；缺省不发 */
  reasoningEffort?: string;
  /** 单次 run() 的最大推理轮次，防止 ReAct 无限循环（默认 30）。**传 0 = 不限制**（#187） */
  maxTurns?: number;
  /** 上下文窗口上限（token），超出时触发历史裁剪（默认 8192） */
  maxContextTokens?: number;
  /** #187：轮末总结单次输出预算（token），默认 8192；长报告需要更大时由配置提高 */
  summaryMaxTokens?: number;
  /** #1210：请求体轨迹预览上限（字符），默认 2MB；0/未配置回落默认 */
  traceBodyPreviewMaxChars?: number;
  /** 单个工具执行的最长耗时（毫秒），超时按失败处理 */
  toolTimeout?: number;
  /** #163：HITL 中断等待上限（毫秒）。传 0 或负数 = 永不超时；缺省用 10 分钟 */
  interruptTimeoutMs?: number;
  /** #246：action=wait 时的硬上限（毫秒），防永久挂起；缺省 30 分钟 */
  interruptHardTimeoutMs?: number;
  /** #163：中断超时处理方式，缺省 `decline`（旧行为） */
  interruptTimeoutAction?: InterruptTimeoutAction;
  /**
   * #171：当前运行环境是否有真实的「中断应答通道」。默认 true（Web/桌面端经 WS 回 interrupt_result）。
   * CLI（未实现 interrupt 分支）与子代理（事件被丢弃）必须传 false ——
   * 否则授权卡没人能答，表现为界面冻结 interruptTimeoutMs（action=wait 时永久挂死）。
   */
  interruptCapable?: boolean;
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
  /**
   * 功能 D：子代理专属 system prompt 后缀（追加在基底提示词之后，限定子代理角色/目标）。
   * 主代理不传，默认 undefined；子代理由 SubagentManager 注入 buildSubagentSuffix 产出。
   */
  systemPromptSuffix?: string;
}

export class AgentLoop {
  /** LLM 提供方实例 */
  private provider: LLMProvider;
  /** 工具注册表实例 */
  private toolRegistry: ToolRegistry;
  /** 当前使用的模型标识 */
  private model: string;
  /** 思考强度档位（reasoning_effort）：构造时传入，主对话请求按需下发 */
  private reasoningEffort?: string;
  /** 最大推理轮次（来自 config 或默认 30） */
  private maxTurns: number;
  /** 上下文 token 上限 */
  private maxContextTokens: number;
  /** #187：轮末总结单次输出预算（token） */
  private summaryMaxTokens: number;
  /** #1210：请求体轨迹预览上限（字符） */
  private traceBodyPreviewMaxChars: number;
  /** 工具执行超时（毫秒） */
  private toolTimeout: number;
  /** 工作区根目录 */
  private workspacePath: string;
  /** 当前完整对话消息（含 system / user / assistant / tool） */
  private messages: Message[] = [];
  /** 运行状态（轮次计数、最大轮次、status） */
  private state: AgentState = { turns: 0, maxTurns: 30, status: "idle" };
  /** 从 .moforgerc 解析出的行为规则文本 */
  private projectRules: string | null = null;
  /** .moforgerc 完整配置（allowedCommands/allowedPaths/behavior 等） */
  private moforgerc: MofangrcConfig | null = null;
  /** 项目上下文管理器（探测项目类型、加载 .moforgerc） */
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
  /** 功能 D：子代理专属 system prompt 后缀（主代理为 undefined，基底提示词原样使用） */
  private systemPromptSuffix: string | undefined;
  /** 挂起的中断等待表：interruptId -> { resolve, stepId }（HITL 中断-恢复，决策①，§4.6） */
  private pendingInterrupts = new Map<
    string,
    { resolve: (r: InterruptResponse) => void; stepId?: string; event?: AgentEvent }
  >();
  /** 功能 D：子代理等待表（挂起的主代理按 taskId 注册 Promise，子代理完成时 resolve 唤醒） */
  private subagentWaiters = new Map<string, (r: SubagentResult) => void>();
  /** 功能 D：已完成的子代理结果缓存（供 awaitSubagents 幂等返回，避免重复挂起） */
  private subagentResults = new Map<string, SubagentResult>();
  /** 中断等待的超时定时器表：interruptId -> timer（断线/超时置 expired，防 generator 永久挂起，§6） */
  private interruptTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** #163：中断等待上限（毫秒），由 config 注入；<=0 或 action=wait 表示走硬上限 */
  private interruptTimeoutMs = DEFAULT_INTERRUPT_TIMEOUT_MS;
  /** #246：action=wait 的硬上限（毫秒），由 config 注入；防永久挂起 */
  private interruptHardTimeoutMs = DEFAULT_INTERRUPT_HARD_TIMEOUT_MS;
  /** #163：超时处理方式（见 InterruptTimeoutAction） */
  private interruptTimeoutAction: InterruptTimeoutAction = "decline";
  /** #171：无应答通道时置 false，授权卡退化为快速拒绝（不挂起） */
  private interruptCapable = true;
  /**
   * #179：早到的中断响应缓冲。
   *
   * async generator 的语义决定了「yield 中断事件」与「awaitInterrupt 登记 pendingInterrupts」
   * 之间隔着一个 next()。若响应在这之间到达（自动应答门、重连补发后用户秒点、前端重试），
   * 旧实现的 resolveInterrupt 因 id 未注册直接返回 false，响应被丢弃 → 门白等到超时。
   * 这里把未匹配的响应暂存，等登记时立即消费；容量做上限，避免遗弃 id 无限堆积。
   */
  private earlyInterruptResponses = new Map<string, InterruptResponse>();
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
  /** #193：目录/项目画像是否已注入本次会话的 system prompt */
  private directoryProfileInjected: boolean = false;
  /** §S2：上次偏好提炼时间戳（频率限制，避免每条消息都烧一次 LLM） */
  private lastProfileDigestAt: number = 0;
  /** 上次已沉淀的用户提问文本（问题6 修复：会话内去重，避免同一条提问被反复写入画像） */
  private lastRecordedQuestion = "";
  /** 会话恢复时预加载的历史消息，首次 run 注入后清空 */
  private historyMessages: Message[] = [];
  /** §18.6.1 H1: 取消标志。cancel() 置 true 后,各 await 后检查并提前结束生成器 */
  private aborted = false;
  /** §18.6.1 H1: 取消控制器,信号透传给底层 LLM/工具调用,使其可被中断 */
  private abortController: AbortController | null = null;
  /** §18.6.1 H1: 当前正在执行的工具自身的 AbortController（executeWithTimeout 创建），cancel/超时据此中断子进程 */
  private activeToolAbort: AbortController | null = null;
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
  /** #58 成本真实化:token 累计（真实 usage 优先，无真实值轮次按 字符/4 估算补齐） */
  private costInputTokens = 0;
  private costOutputTokens = 0;
  /** #58:本轮任务 LLM 调用轮次 / 其中拿到真实 usage 的轮次（tokensSource 判定依据） */
  private costRounds = 0;
  private costMeasuredRounds = 0;
  /** #58:上一轮 LLM 调用真实用量（随 context_info.metadata.measured 下发，供前端实测优先展示） */
  private lastMeasuredUsage?: {
    promptTokens: number;
    completionTokens: number;
    cachedTokens?: number;
  };
  /** #58 自适应阈值:估算/实测校准因子 EMA（真实 prompt / 估算 prompt），85%/90% 决策阈值乘该因子 */
  private calibFactor = 1;
  private calibSamples = 0;
  /** #58:最近一次 LLM 调用前的 prompt 估算 token（校准分母） */
  private lastPromptEstimate = 0;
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
  /** Q1 修复：最近一次 compose 的话题引用与召回轮次，供每轮实时重算 context_info 时复用（避免重复检索） */
  private lastContextTopics: string[] = [];
  private lastContextTurns: number[] = [];
  /**
   * #42-2：本轮工具调用成败记账（每次 run()/executePlan 入口重置）。
   * 为什么不用 messages 推断：tool 消息的 content 把失败编码成「错误: xxx」字符串，靠前缀猜成败既脆弱
   * 又拿不到统计口径；直接在工具执行处记录 result.success 才是权威数据源（同源 agent_trace 的 success 字段）。
   */
  private roundToolStats: { total: number; failed: number } = { total: 0, failed: 0 };

  /**
   * #186：本轮事实采集（每次 run()/executePlan 入口重置）。
   *
   * 轮末总结的输入此前来自 `this.messages` 的「最近 24 条 × 单条 1000 字」——
   * 多步任务里前面的步骤会被整条丢掉，总结只能看见后半截，于是「只有部分描述、还不准」。
   * 这里改为在工具/文件/步骤的**执行处**逐条记账：每次调用都留痕（工具名、关键入参、
   * 成败、耗时、出参），不再受「消息条数」影响。文本侧只在构造输入时对单条超长输出做
   * 首尾保留并显式标注，不会整条消失。
   */
  private roundToolFacts: ToolCallRecord[] = [];
  private roundFileFacts: Array<{ path: string; operation: string; additions: number; deletions: number }> = [];
  /** #186：本轮执行计划（executePlan 期间持有引用；步骤 status 会被原地改写，故总结时读到的就是终态） */
  private roundPlan: ExecutionPlan | null = null;
  /** #186：工具调用 → 所属计划步骤（仅计划模式有；用于总结里标明「哪一步做了什么」） */
  private roundToolStepTitles = new Map<string, string>();

  /** #189：空转检测 —— 连续无进展轮数与上一轮的工具签名 */
  private noProgressTurns = 0;
  private lastToolSignature = "";

  /**
   * #189：空转硬门 —— 连续 N 轮既没有文件改动、也没有「新的」成功工具调用，判定为原地打转。
   *
   * 判据刻意保守：只要这一轮有文件改动，或成功工具的签名与上一轮不同，就算有进展。
   * @returns true 表示已达到阈值，调用方应强制收尾
   */
  private noteTurnProgress(
    signature: string,
    hadSuccess: boolean,
    hadFileChange: boolean,
  ): boolean {
    const repeated = signature !== "" && signature === this.lastToolSignature;
    const progressed = hadFileChange || (hadSuccess && !repeated);
    this.noProgressTurns = progressed ? 0 : this.noProgressTurns + 1;
    this.lastToolSignature = signature;
    return this.noProgressTurns >= MAX_NO_PROGRESS_TURNS;
  }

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

/**
 * 构造 Agent 核心循环。
 * @param config 运行配置（provider / toolRegistry / model / maxTurns / workspacePath / sessionId 等）；
 *   缺省项回退默认值（maxTurns=30、maxContextTokens=32768、workspacePath=process.cwd()）
 */
  constructor(config: AgentLoopConfig) {
    this.provider = config.provider;
    this.toolRegistry = config.toolRegistry;
    this.model = config.model;
    this.reasoningEffort = config.reasoningEffort;
    // #190：0 = 不限制是合法值；负数/NaN 视为误配置回退 30（否则负数会被 turnLimit 当成「不限」）
    this.maxTurns = config.maxTurns ?? 30;
    if (!Number.isFinite(this.maxTurns) || this.maxTurns < 0) this.maxTurns = 30;
    this.maxContextTokens = config.maxContextTokens || DEFAULT_MAX_CONTEXT_TOKENS;
    // #190：输出预算是「必须为正」的参数，0/负数会让模型返回空（与 setSummaryMaxTokens 同口径）
    this.summaryMaxTokens =
      typeof config.summaryMaxTokens === "number" && config.summaryMaxTokens > 0
        ? config.summaryMaxTokens
        : 8192;
    this.toolTimeout = config.toolTimeout || DEFAULT_CONFIG.agent.toolTimeout;
    // #1210：请求体预览上限（字符），缺省 2MB；非法/0 回落默认
    this.traceBodyPreviewMaxChars =
      typeof config.traceBodyPreviewMaxChars === "number" && config.traceBodyPreviewMaxChars >= 1024
        ? config.traceBodyPreviewMaxChars
        : 2 * 1024 * 1024;
    // #163：用 typeof 判定而非 `||`——0 是合法值（永不超时），不能被 `||` 吞成默认
    this.interruptTimeoutMs =
      typeof config.interruptTimeoutMs === "number"
        ? // #263：0 是合法值（交给 hardTimeout 接管），但 Infinity/超大值须钳到 setTimeout 上限
          config.interruptTimeoutMs > 0
          ? Math.min(config.interruptTimeoutMs, MAX_TIMER_TIMEOUT_MS)
          : config.interruptTimeoutMs
        : DEFAULT_INTERRUPT_TIMEOUT_MS;
    this.interruptTimeoutAction = config.interruptTimeoutAction || "decline";
    // #246：wait 硬上限，只接受正数；0/负数视为未配置（退回默认 30 分钟，绝不允许无限）
    // #263：再钳到 setTimeout 有效上限——Infinity/超大值会让 Node 按 ~1ms 处理，授权卡形同虚设。
    this.interruptHardTimeoutMs =
      typeof config.interruptHardTimeoutMs === "number" && config.interruptHardTimeoutMs > 0
        ? Math.min(config.interruptHardTimeoutMs, MAX_TIMER_TIMEOUT_MS)
        : DEFAULT_INTERRUPT_HARD_TIMEOUT_MS;
    // #171：只有显式传 false 才关闭（缺省保持可应答，避免改动既有 Web 调用点）
    this.interruptCapable = config.interruptCapable !== false;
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
    this.systemPromptSuffix = config.systemPromptSuffix;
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
  /** #104：本轮唯一标识（会话内全局唯一，每轮 run()/executePlan() 入口生成）。
   *  与 `round`（可能跨轮重置）解耦，前端按此分组避免跨轮串台。 */
  private currentRoundId = "";

  /**
   * 加载历史对话消息到内部上下文（用于会话恢复）
   * 消息将在首次 run() 初始化 system prompt 后注入
   */
  loadHistory(messages: Message[]): void {
    this.historyMessages = messages.filter((m) => m.role !== "system");
    this.turnCounter = Math.floor(this.historyMessages.length / 2);
    // #131：确定性重置——loadHistory 由 agent-service 在「会话切换」时调用；此前历史仅暂存于
    // historyMessages，依赖 ensureInitialized 的 messages.length>0 守卫时序注入。同目录复用 +
    // 守卫早退时注入断链，compose 的 recent 只剩当轮消息（实测 90 tokens、估算 499 vs 真实 6161）。
    // 清空旧消息使守卫失效 → ensureInitialized 必然重新装配 system prompt + 注入本会话历史，
    // compose 统计随之恢复正确（会话累计口径）。
    this.messages = [];
    // 历史轮次作为本会话起点：让首轮 run 的 round 接续历史，而非从 0 重数
    this.sessionTurns.set(this.sessionId, this.turnCounter);
    this.currentSessionTurn = this.turnCounter > 0 ? this.turnCounter : 0;
  }

  /** 读取当前绑定的会话 id（供后端在跨会话复用同目录 agent 时判断是否需要重新锚定身份）。 */
  getSessionId(): string {
    return this.sessionId;
  }

  /** 读取当前 LLM 提供方（供子代理复用同一 provider，避免重复构造凭据） */
  getProvider(): LLMProvider {
    return this.provider;
  }

  /** 读取当前工具注册表（供子代理按 riskLevel 过滤构建受限副本） */
  getToolRegistry(): ToolRegistry {
    return this.toolRegistry;
  }

  /** 读取工作区根目录（供子代理继承） */
  getWorkspacePath(): string {
    return this.workspacePath;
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
   * 【#154 真修复】运行配置热更新：目录级 agent 常驻复用（makeConfigKey 不含 maxTurns/maxContextTokens，
   * 改设置不会重建实例），此前用户把「最大对话轮次」改成 3000 对已缓存 agent 完全无效、仍按旧值 30 跑。
   * 由 AgentService 在每次 runAgent 前调用：仅刷新上限数值，不重建实例、不丢对话上下文。
   */
  setMaxTurns(n: number): void {
    // #187：0 = 不限制（合法值），只有负数/NaN 才忽略；此前 `!(n > 0)` 会把「不限」吞成旧值
    if (!Number.isFinite(n) || n < 0) return;
    this.maxTurns = n;
    this.state.maxTurns = n;
  }

  /**
   * #187：本次运行实际使用的轮次上限。maxTurns=0 表示不限制 ——
   * 仍然有熔断（连续失败 5 次冷却 60s）、停滞告警与用户「停止任务」兜底，不会静默烧到底。
   */
  private turnLimit(): number {
    return this.maxTurns > 0 ? this.maxTurns : Number.POSITIVE_INFINITY;
  }

  /**
   * 【#154 真修复】热更新上下文预算（token）。同步透传到 contextComposer——其 90% 折叠/85% 裁剪阈值
   * 均按预算计算，不透传会出现「AgentLoop 侧已放宽、composer 仍按旧预算把历史压没」的割裂。
   */
  setMaxContextTokens(n: number): void {
    if (!(n > 0)) return;
    this.maxContextTokens = n;
    this.contextComposer?.setBudget(n);
  }

  /** #187：热更新轮末总结的输出预算（目录级 agent 常驻复用，改设置即时生效） */
  setSummaryMaxTokens(n: number): void {
    if (!(n > 0)) return;
    this.summaryMaxTokens = n;
  }

  /**
   * #163：热更新 HITL 中断超时策略。目录级 agent 常驻复用，设置页改完必须即时生效。
   * 与 maxTurns 同理：不重建实例、不丢已建立的对话上下文。
   */
  setInterruptTimeout(timeoutMs: number, action: InterruptTimeoutAction): void {
    // #263（三轮审查 P2）：构造路径已钳制，热更新路径此前遗漏——设置页把超时改成 >2^31-1 的
    // 有限值时，setTimeout 会回退到 ~1ms，授权卡刚显示就超时。这里与构造路径同口径钳制；
    // 0/负数保持原值（awaitInterrupt 会走 hardTimeout），NaN/Infinity 退回默认。
    this.interruptTimeoutMs = Number.isFinite(timeoutMs)
      ? timeoutMs > 0
        ? Math.min(timeoutMs, MAX_TIMER_TIMEOUT_MS)
        : timeoutMs
      : DEFAULT_INTERRUPT_TIMEOUT_MS;
    this.interruptTimeoutAction = action || "decline";
  }

  /**
   * 首次运行的一次性初始化（run() 与 executePlan() 共用，消除两处复制粘贴，§6 去重）：
   *  1. 载入 .moforgerc 行为规则，并将其 allowedCommands/allowedPaths 注入安全白名单；
   *  2. 发现并连接 MCP 服务器，注册其代理工具（tools 暴露给 LLM）；
   *  3. 注册 RAG 检索 / 索引工具（若配置了 ragService）；
   *  4. 探测项目类型、构建 system prompt、注入 loadHistory 预加载的历史对话。
   * 幂等：仅在 `messages` 为空（尚未初始化）时执行；双路径都先 await 本方法再继续各自主循环。
   */
  private async ensureInitialized(): Promise<void> {
    if (this.messages.length > 0) return;

    if (this.projectRules === null) {
      try {
        this.moforgerc = await this.projectContext.loadMofangrc();
        this.projectRules = this.moforgerc?.behavior || null;
      } catch {
        /* .moforgerc 缺失非致命 */
      }
    }
    // 安全规则自定义：从 .moforgerc 注入额外允许的命令和路径
    if (this.moforgerc) {
      if (this.moforgerc.allowedCommands) {
        for (const cmd of this.moforgerc.allowedCommands) addAllowedCommand(cmd);
      }
      if (this.moforgerc.allowedPaths) {
        for (const p of this.moforgerc.allowedPaths) addAllowedPath(p);
      }
    }

    // MCP 服务器发现与工具注册
    if (!this.mcpManager) {
      // #192：MCP 是软件级能力 —— 所有 agent 共用同一管理器与同一批子进程，
      // connectAll 对已连接的 server 幂等跳过；会话之间只是各自把工具定义注册进自己的 registry。
      this.mcpManager = getSharedMcpManager();
      try {
        const configs = this.mcpManager.loadServerConfigs(this.workspacePath);
        if (configs.size > 0) {
          // #176：传工作目录 —— 既用于项目级 MCP 的信任判定，也用于锚定子进程 cwd
          const connected = await this.mcpManager.connectAll(configs, this.workspacePath);
          if (connected.length > 0) {
            const proxyTools = await this.mcpManager.getProxyToolDefs();
            // #181：逐工具注册并吞单点异常 —— 一个名字冲突不应连带整批 MCP 工具消失。
            for (const tool of proxyTools) {
              try {
                this.toolRegistry.register(tool);
              } catch (err) {
                console.warn(
                  `[MCP] 工具 ${tool.definition.function.name} 注册跳过：${(err as Error).message}`,
                );
              }
            }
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
      content: buildSystemPrompt(rules, this.model, this.workspacePath, this.systemPromptSuffix),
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
    // #58 自适应阈值:估算 token 乘校准因子后再参与预算累计
    let currentTokens = systemMsg
      ? (await this.provider.countTokens([systemMsg], this.model)) * this.calibFactor
      : 0;
    const keep: Message[] = systemMsg ? [systemMsg] : [];

    // 从后往前扫描，保留最近的消息
    const nonSystem = this.messages.filter((m) => m.role !== "system");
    const reversed: Message[] = [];

    for (let i = nonSystem.length - 1; i >= 0; i--) {
      const msg = nonSystem[i];
      const estimated = await this.provider.countTokens([msg], this.model);
      if (currentTokens + estimated * this.calibFactor > this.maxContextTokens * 0.85) {
        break; // 留 15% 给 LLM 输出
      }
      reversed.push(msg);
      currentTokens += estimated;
    }

    // 恢复正序
    for (let i = reversed.length - 1; i >= 0; i--) {
      keep.push(reversed[i]);
    }

    this.messages = sanitizeToolConversation(keep);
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
    usage?: { promptTokens?: number; completionTokens?: number; cacheReadTokens?: number };
    responseMeta?: { id?: string; model?: string; created?: number };
  }> {
    let lastError: unknown;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        let fullContent = "";
        let finalToolCalls: ToolCall[] = [];
        let finishReason: string | null = null;
        // #287：响应顶层 id/model/created 从 Provider 末块透传到轨迹。
        let lastResponseMeta: { id?: string; model?: string; created?: number } | undefined;
        let lastUsage:
          | { promptTokens?: number; completionTokens?: number; cacheReadTokens?: number }
          | undefined;

        for await (const chunk of this.provider.chat(messages, {
          model: this.model,
          tools,
          reasoningEffort: this.reasoningEffort,
          signal,
        })) {
          if (chunk.responseMeta) lastResponseMeta = chunk.responseMeta;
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
          // #58:finish_reason 不 break——流末 usage chunk 在其后，提前终止会丢弃真实用量；
          // 仅记录并继续消费到流自然结束（usage chunk 消费完后 for await 自行退出）。
          if (chunk.finishReason === "tool_calls") {
            finishReason = "tool_calls";
            continue;
          }
          if (chunk.finishReason === "stop") {
            finishReason = "stop";
            continue;
          }
        }
        yield {
          content: "",
          toolCalls: finalToolCalls,
          finishReason,
          reasoning: null,
          usage: lastUsage,
          responseMeta: lastResponseMeta,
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
    // 中断当前运行的工具（如 bash 子进程），使其随 signal 被 kill
    if (this.activeToolAbort) {
      this.activeToolAbort.abort();
      this.activeToolAbort = null;
    }
    // 解除所有挂起的子代理等待，避免主代理 generator 因 awaitSubagents 永久挂起
    for (const [id, waiter] of this.subagentWaiters) {
      this.subagentWaiters.delete(id);
      waiter({ taskId: id, success: false, summary: "已取消", error: "任务已取消" });
    }
    // #180：同样解锁所有挂起的中断。旧实现只解子代理，中断仍留在 pendingInterrupts 里，
    // 用户按「停止任务」或 Esc 之后 core 还会白等到 interruptTimeoutMs（action=wait 时永久）。
    // 统一按「confirm 拒绝 + 已取消」解锁：四个消费点都以 resp.kind 判别，
    // 非 confirm 卡（ask 取 batch 答案）会自然落到「未作答」分支，不会误判为批准。
    for (const [id, entry] of this.pendingInterrupts) {
      const timer = this.interruptTimers.get(id);
      if (timer) {
        clearTimeout(timer);
        this.interruptTimers.delete(id);
      }
      entry.resolve({ kind: "confirm", approved: false, reason: "已取消" });
    }
    this.pendingInterrupts.clear();
    // 取消后不再保留早到响应，避免同一 id 在下一轮被误消费
    this.earlyInterruptResponses.clear();
  }

  /**
   * §10.7 成本透明:产出 cost_update 事件（#58 成本真实化）。
   * token 优先采用 Provider 真实用量累计（costInputTokens/costOutputTokens），
   * 无真实值轮次按 字符/4 估算补齐；金额仍按粗粒度价格表估算（不做全量价格表），
   * tokensSource 标注口径：measured=全部轮次有真实值 / mixed=部分 / estimated=全部估算。
   */
  private buildCostUpdate(): AgentEvent {
    const inputTokens = Math.round(this.costInputTokens);
    const outputTokens = Math.round(this.costOutputTokens);
    const price = COST_PRICE_TABLE[this.model] ?? COST_PRICE_TABLE.default;
    const estimatedCostUsd =
      (inputTokens / 1_000_000) * price.in + (outputTokens / 1_000_000) * price.out;
    const tokensSource: "measured" | "mixed" | "estimated" =
      this.costMeasuredRounds === 0
        ? "estimated"
        : this.costMeasuredRounds >= this.costRounds
          ? "measured"
          : "mixed";
    return {
      type: "cost_update",
      sessionId: this.sessionId,
      inputTokens,
      outputTokens,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
      tokensSource,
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
    // #58 成本真实化:token 累计（真实 usage 优先）与轮次统计一并重置
    this.costInputTokens = 0;
    this.costOutputTokens = 0;
    this.costRounds = 0;
    this.costMeasuredRounds = 0;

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

    // #193：目录/项目画像 —— 该目录历史沉淀的技术栈与常用命令，每个会话注入一次。
    // 与会话记忆（本会话聊过什么）、全局用户画像（用户偏好）是三个独立层级。
    this.injectDirectoryProfile();

    // 会话记忆检索：在首次对话时注入相关历史轮次
    this.turnCounter++;
    // 设计文档 Issue A：round 改为会话级轮次——同一目录 agent 跨会话复用时不再累积
    const sessionTurn = (this.sessionTurns.get(this.sessionId) ?? 0) + 1;
    this.sessionTurns.set(this.sessionId, sessionTurn);
    this.currentSessionTurn = sessionTurn;
    // #104：每轮生成会话内唯一 roundId，供前端按此分组（避免 round 跨轮重置串台）
    this.currentRoundId = this.genUuid();
    // #42-2：新的一轮（一次用户提问）开始，重置本轮工具成败记账
    this.roundToolStats = { total: 0, failed: 0 };
    // #186：事实清单同轮重置（轮末总结的唯一输入源）
    this.roundToolFacts = [];
    this.roundFileFacts = [];
    this.roundPlan = null;
    this.roundToolStepTitles.clear();
    // #189：空转检测同轮重置
    this.noProgressTurns = 0;
    this.lastToolSignature = "";

    let activeMessages: Message[];

    // #58:compose 前同步校准因子，90% 折叠决策用校准后总量（自适应阈值）
    this.contextComposer?.setCalibrationFactor(this.calibFactor);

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
          metadata: {
            ...assembly.metadata,
            // #58:附带上一轮真实用量与校准状态（首轮 measured 为 undefined，前端退回估算口径）
            measured: this.lastMeasuredUsage,
            calibration: { factor: this.calibFactor, samples: this.calibSamples },
          },
        } as AgentEvent;
        // 能力 B 轨迹：缓存 token 拆解供后续 context 类 trace 复用（TS 不复算 token，§6.1）
        if (assembly.metadata?.tokenBreakdown) {
          this.lastContextBreakdown = assembly.metadata.tokenBreakdown as Record<string, number>;
        }
        // Q1 修复：缓存话题引用与召回轮次，供主循环每轮重算 context_info 时复用（不重复检索记忆）。
        this.lastContextTopics = assembly.metadata?.topicsReferenced ?? [];
        this.lastContextTurns = assembly.metadata?.turnsRetrieved ?? [];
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
    for (let turn = 0; turn < this.turnLimit(); turn++) {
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

      // Token 检查与裁剪：超出限制时保留最新消息。
      // #58 自适应阈值:估算值乘校准因子（实测/估算比 EMA）再比较；并缓存本轮估算作校准分母与兜底累计。
      const estimated = await this.provider.countTokens(activeMessages, this.model);
      this.lastPromptEstimate = estimated;
      const roundEstimatedInput = estimated;
      const roundOutCharsStart = this.costOutputChars;
      if (estimated * this.calibFactor > this.maxContextTokens * 0.85) {
        this.messages = activeMessages;
        await this.trimMessages();
        activeMessages = this.messages;
      }

      // Q1 修复：每轮 LLM 调用前用「当前」activeMessages 实时重算并下发 context_usage，
      // 解决此前只在 run() 开头算一次、后续轮次上下文增长时进度条冻结的问题。
      if (this.contextComposer) {
        const liveBreakdown = await this.contextComposer.computeBreakdown(activeMessages);
        this.lastContextBreakdown = liveBreakdown; // 同步给下方 trace 复用，提升轨迹准确度
        yield {
          type: "context_info",
          metadata: {
            topicsReferenced: this.lastContextTopics,
            turnsRetrieved: this.lastContextTurns,
            tokenBreakdown: liveBreakdown,
            measured: this.lastMeasuredUsage,
            calibration: { factor: this.calibFactor, samples: this.calibSamples },
          },
        } as AgentEvent;
      }

      // §10.7 成本透明:累计输入字符（估算 token = 字符/4）；#58 起同时计轮次供 tokensSource 判定
      this.costInputChars += JSON.stringify(activeMessages).length;
      this.costRounds++;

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
      const reqMeta = this.provider.getRequestMeta(activeMessages, {
        model: this.model,
        tools: tools.length > 0 ? tools : undefined,
      });
      yield this.buildTrace({
        turn: traceTurn,
        stepId: null,
        kind: "llm_request",
        model: this.model,
        toolsCount: tools.length,
        promptPreview: this.filterCredentials(JSON.stringify(activeMessages).slice(0, 2000)),
        requestMeta: reqMeta
          ? {
              ...reqMeta,
              // #1210：请求体预览上限从 4000 提到 2MB——旧上限把含长系统提示的 JSON 截断成非法 JSON，
              // 前端 JSON.parse 失败只能退化成纯文本（用户实测「请求体显示为文本且被截断」）。
              // 用户明确：正常 AI 交互请求体约 1MB 级，直接完整保存即可，不必担心 DB 膨胀；
              // 2MB 仅作防异常的兜底（恶意/超大请求不至于撑爆 sessions.db）。
              bodyPreview: reqMeta.bodyPreview
                ? this.filterCredentials(reqMeta.bodyPreview.slice(0, this.traceBodyPreviewMaxChars))
                : undefined,
            }
          : undefined,
      });
      let turnUsage: { promptTokens?: number; completionTokens?: number; cacheReadTokens?: number } | undefined;
      // #287：本次 LLM 响应的顶层元数据，随 llm_response 轨迹落库。
      let turnResponseMeta: { id?: string; model?: string; created?: number } | undefined;

      try {
        // #233：部分模型（deepseek-v4.1-flash 等）**不走** reasoning_content 通道，
        // 而是把 `<think>…</think>` 直接夹在 content 里返回。前端只认 thinking 事件，
        // 于是这些标签连同思考正文一起以纯文本渲染进对话气泡 —— 用户看到裸 `<think>`。
        // 在 core 流式层拆分（每次 LLM 调用一个实例，跨 chunk 保持状态）：
        // 思考段转 thinking 事件，其余仍是正文。CLI / Web / 桌面端同时受益。
        const thinkSplitter = new ThinkTagSplitter();
        for await (const chunk of this.retryChat(
          activeMessages,
          tools.length > 0 ? tools : undefined,
          3,
          this.abortController?.signal,
        )) {
          if (chunk.responseMeta) turnResponseMeta = chunk.responseMeta;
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
            // #233：先拆 <think> 段 —— 思考走 thinking 事件，正文才进 fullContent 与对话气泡。
            const split = thinkSplitter.push(chunk.content);
            if (split.thinking) {
              this.costOutputChars += split.thinking.length;
              yield {
                type: "thinking",
                phase: "chat",
                content: this.filterCredentials(split.thinking),
              };
            }
            if (split.text) {
              this.costOutputChars += split.text.length;
              fullContent += split.text;
              yield { type: "text", content: this.filterCredentials(split.text) };
            }
          }
          // §10.7 成本透明:Provider 返回真实用量则采用（#58 成本真实化：直接累计真实 token，
          // 替换原「真实 token ×4 转回字符再 ÷4」的绕圈口径；同步更新校准因子 EMA）
          if (chunk.usage) {
            turnUsage = chunk.usage;
            this.costMeasuredRounds++;
            this.costInputTokens +=
              (chunk.usage.promptTokens ?? 0) > 0
                ? chunk.usage.promptTokens!
                : roundEstimatedInput;
            this.costOutputTokens +=
              (chunk.usage.completionTokens ?? 0) > 0
                ? chunk.usage.completionTokens!
                : Math.round((this.costOutputChars - roundOutCharsStart) / 4);
            // #58 自适应阈值:校准因子 EMA（ratio = 真实 prompt / 估算 prompt，clamp 防异常）
            if (this.lastPromptEstimate > 0 && (chunk.usage.promptTokens ?? 0) > 0) {
              const ratio = chunk.usage.promptTokens! / this.lastPromptEstimate;
              this.calibFactor = Math.min(5, Math.max(0.2, this.calibFactor * 0.7 + ratio * 0.3));
              this.calibSamples++;
            }
            this.lastMeasuredUsage = {
              promptTokens: chunk.usage.promptTokens ?? 0,
              completionTokens: chunk.usage.completionTokens ?? 0,
              ...(chunk.usage.cacheReadTokens
                ? { cachedTokens: chunk.usage.cacheReadTokens }
                : {}),
            };
          }
          if (chunk.toolCalls && chunk.toolCalls.length > 0) {
            finalToolCalls = chunk.toolCalls;
          }
          if (chunk.finishReason === "tool_calls") break;
          if (chunk.finishReason === "stop") break;
          // §18.6.1 H1: 流式期间若被取消,立即结束生成器
          if (this.aborted) break;
        }

        // #233：收尾 —— 模型被截断时思考段可能没有闭合标签，把残留缓冲按思考/正文吐出来，
        // 否则尾部内容会凭空丢失（用户看到回答少一截）。
        {
          const tail = thinkSplitter.flush();
          if (tail.thinking) {
            this.costOutputChars += tail.thinking.length;
            yield {
              type: "thinking",
              phase: "chat",
              content: this.filterCredentials(tail.thinking),
            };
          }
          if (tail.text) {
            this.costOutputChars += tail.text.length;
            fullContent += tail.text;
            yield { type: "text", content: this.filterCredentials(tail.text) };
          }
        }

        // #58:本轮 Provider 未回传真实 usage（如旧版 Ollama）→ 输入按本轮估算、输出按 字符/4 补累计
        if (!turnUsage) {
          this.costInputTokens += roundEstimatedInput;
          this.costOutputTokens += Math.round((this.costOutputChars - roundOutCharsStart) / 4);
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
          responseMeta: turnResponseMeta,
        });

        // §18.6.1 H1: 取消后提前收尾
        if (this.aborted) {
          // 记忆补漏：取消也必须索引本轮（否则该轮永久不可召回 → 记忆恒 0）
          await this.indexTurnMemory(fullContent || "");
          // 问题6 修复：取消也沉淀用户提问到画像（否则记忆面板恒 0）
          void this.digestProfile();
          // P0 修复（会话切回卡「进行中」）：取消提前 return 必须显式落终态。
          // 此前不置 status，state 残留 'thinking'/'acting' → isRunning() 恒 true → 服务端
          // /task-state 误报 isRunning → 前端切回该会话即 resumeWS 并把 isRunning 置 true，
          // 「执行中」扫光条永驻（用户反馈「切会话后状态还在进行中」）。
          this.state = { ...this.state, status: "done" };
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

        // 将 LLM 的 tool_calls 消息加入历史（幂等：与尾部已有同调用签名的 assistant 去重，
        // 防御重复 push 产生的 A,A,T,T 畸形序列——严格网关会 400）
        const callSig = finalToolCalls.map((tc) => tc.id).join("|");
        const tail = this.messages[this.messages.length - 1];
        const duplicated =
          !!tail &&
          tail.role === "assistant" &&
          (tail as any).tool_calls?.map((tc: any) => tc.id).join("|") === callSig;
        if (!duplicated) {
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
        }

        // 逐个执行工具
        // #189：本轮进展标记（空转检测用）
        let turnHadSuccess = false;
        let turnHadFileChange = false;
        for (const tc of finalToolCalls) {
          // §18.6.1 H1: 工具执行前若已取消,直接收尾
          if (this.aborted) {
            // #16 同款补漏（#全量审查）：取消前补齐可能残缺的 assistant(tool_calls)→tool 配对，
            // 否则重开会话时该轮 tool_calls 无对应 tool 结果 → 孤儿消息 / OpenAI 协议违规。
            this.sealToolCallPairs();
            // 记忆补漏：取消也必须索引本轮（否则该轮永久不可召回 → 记忆恒 0）
            await this.indexTurnMemory(fullContent || "");
            // 问题6 修复：取消也沉淀用户提问到画像（否则记忆面板恒 0）
            void this.digestProfile();
            // P0 修复（会话切回卡「进行中」）：同上，取消 return 前必须落终态，否则 isRunning() 恒 true。
            this.state = { ...this.state, status: "done" };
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
            tc.id,
          );
          if (!proceed) continue;

          // 工具执行超时保护：复用 executeWithTimeout（与 runStepReAct 共用）
          // 传入 activeMessages：composer 模式下它才是本轮真正发给模型的消息序列，
          // 用 this.messages（全量历史）会把预算算得过小，导致历史检索过度裁剪。
          const toolStart = Date.now();
          try {
            const result = await this.executeWithTimeout(toolName, params, activeMessages);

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
                // #186：改动清单也进事实源（总结要能列出「动了哪些文件、多少行」）
                this.roundFileFacts.push({
                  path: fc.path,
                  operation: fc.operation,
                  additions: diffResult.additions,
                  deletions: diffResult.deletions,
                });
                // #189：本轮有文件改动 = 有进展
                turnHadFileChange = true;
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

            // #42-2：记录本轮工具真实成败（两条 push 分支之前，成功/失败都记）
            this.roundToolStats.total += 1;
            if (!result.success) this.roundToolStats.failed += 1;
            // #189：本轮至少成功一次（空转检测用；是否算「新进展」还要看签名是否重复）
            if (result.success) turnHadSuccess = true;
            // #186：逐次调用留痕（轮末总结的事实源；不随对话条数被丢弃）
            this.roundToolFacts.push({
              id: tc.id,
              toolName,
              request: params,
              response: result,
              status: result.success ? "success" : "error",
              durationMs: Date.now() - toolStart,
              timestamp: new Date().toISOString(),
            });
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

            // #42-2：超时同样是失败（计入 failed，与 agent_trace 的 success=false 口径一致）
            this.roundToolStats.total += 1;
            this.roundToolStats.failed += 1;
            // #186：超时也进事实清单（失败原因要能进总结）
            this.roundToolFacts.push({
              id: tc.id,
              toolName,
              request: params,
              response: timeoutResult,
              status: "timeout",
              durationMs: Date.now() - toolStart,
              timestamp: new Date().toISOString(),
            });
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

        // #189：空转硬门 —— 连续 N 轮无文件改动、且没有「新的」成功工具 → 强制收尾，
        // 避免 maxTurns=0（不限）时模型换着工具轮流失败 / 反复执行同一命令却毫无产出。
        {
          const turnSig = finalToolCalls
            .map((tc) => `${tc.function.name}:${tc.function.arguments}`)
            .join("|");
          if (this.noteTurnProgress(turnSig, turnHadSuccess, turnHadFileChange)) {
            yield {
              type: "text",
              content: `\n(连续 ${MAX_NO_PROGRESS_TURNS} 轮没有实际进展，已自动收尾。如需继续，请把任务拆小后重新发起。)`,
            } as AgentEvent;
            yield {
              type: "stuck_warning",
              stuckSeconds: 0,
              hint: `已连续 ${MAX_NO_PROGRESS_TURNS} 轮无文件改动、无新的工具结果，判定为原地打转并自动收尾。`,
            } as AgentEvent;
            yield { type: "done" };
            this.state = { ...this.state, status: "done" };
            return;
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
    // 问题6 修复：触顶也沉淀用户提问到画像（否则记忆面板恒 0）
    void this.digestProfile();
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
    // #188：主循环仍在跑时禁止重跑。
    // 两条执行流会共用 pendingFileChanges / activeToolAbort / stuckTimer：
    // 文件改动会串到对方的事件里，cancel 只能杀掉最后一条工具，停滞告警也会互相覆盖。
    // 挂起中断期间 isRunning() 同样为 true（状态保持 acting），与本轮 #182 的互斥口径一致。
    if (this.isRunning()) {
      yield {
        type: "error",
        message: "Agent 正在执行本轮任务，请等本轮结束后再重跑该步骤",
      } as AgentEvent;
      return;
    }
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
      undefined,
      tcId,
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
    const now = new Date();
    // #106：ts 用 UTC（日志/排序统一口径）；day 必须用「本地日期」——
    // 否则 GMT+8 用户在每天 00:00–08:00 本地时间（= 前一日 UTC）会发生「持久化日期比真实发生日期少一天」的 off-by-one，
    // 让 #106 的「日期持久化」反而存错一天。前端 fmtTime 把 day 当本地零点解析，故这里必须给本地日期。
    const ts = now.toISOString();
    const p2 = (n: number) => String(n).padStart(2, "0");
    const day = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
    // #103：工具类轨迹按 toolName 查分类元数据（category/action），随 trace 下发前端直接渲染徽标
    const toolCategory =
      entry.kind === "tool" && entry.toolName ? getToolMeta(entry.toolName).category : undefined;
    const toolAction =
      entry.kind === "tool" && entry.toolName ? getToolMeta(entry.toolName).action : undefined;
    return {
      type: "trace",
      entry: {
        id: this.genUuid(),
        sessionId: this.sessionId,
        ts,
        // #106：本地日期（YYYY-MM-DD）随 entry_json 持久化落库，前端直接读此字段（与 fmtTime 把 day 当本地零点解析保持一致）
        day,
        round: this.currentRound(),
        // #104：本轮唯一标识（会话内全局唯一），前端按此分组而非易重置的 round
        roundId: this.currentRoundId,
        userQuestion: this.currentUserQuestion,
        toolCategory,
        toolAction,
        ...entry,
      },
    } as AgentEvent;
  }

  /**
   * #70（B+A 条件式总结）：本轮是否需要**额外调一次大模型**做归纳。
   *
   * 用户诉求：「并不是所有问题都是复杂问题，例如『你叫什么』这种可以直接回复，
   * 没必要再做一次二次调用；只有遇到复杂的问题，才需要 agent 额外调一次大模型，
   * 把本次的工具及操作结果重新总结一遍。」
   *
   * 判据：本轮是否产生了**实质过程**——即工具调用次数 > 0。
   * `roundToolStats` 由工具执行处按 result.success 实时记账，是权威来源
   * （见 computeRoundStats 的说明）。纯文本问答轮（0 工具）没有过程可归纳，
   * 再调一次 LLM 只会把 agent 正文复述、甚至劣化（#61 已实证「总结还不如正文」），
   * 故直接复用正文、跳过二次调用。
   *
   * 注：这是「本轮有无过程」的**客观事实**判定（数工具次数），不涉及意图/规划
   * （那仍归 LLM 判定），与「意图/规划判定权归 LLM」的项目原则不冲突。
   */
  needsLlmSummary(): boolean {
    return this.computeRoundStats().total > 0;
  }

  /**
   * 问题1：真正调用大模型生成本轮对话的结构化总结（此前是 Web 侧本地拼接，非模型生成）。
   * 返回 TaskSummary；任何失败都回退到本地机械汇总，保证前端永远有汇总卡。
   *
   * #70（B+A 条件式总结）：入口先过 `needsLlmSummary()` 门——
   *   · 纯问答轮（0 工具）→ 走 B：**不调 LLM**，直接把 agent 最终答复当结果报告；
   *   · 过程性轮次（有工具）→ 走 A：调 LLM，基于「未截断的最终答复 + 完整对话记录」归纳。
   * @param round 会话级轮次（与轨迹 round 一致）
   */
  async summarizeRound(
    round: number,
    outcome: "done" | "cancelled" | "error" = "done",
    /** #105：流式回调——LLM 边生成 overview 边把「增量片段」回传，供前端打字机展示。传 null 表示丢弃流式。 */
    onDelta?: (delta: string) => void,
  ): Promise<TaskSummary | null> {
    // #193：轮末把本轮事实沉淀为目录画像（规则化提炼，不额外调用 LLM）。
    // 放在最前面，保证纯问答轮也能积累（不依赖 needsLlmSummary）。
    this.recordDirectoryProfile();
    const userQ = (this.currentUserQuestion || this.lastUserMessage || "").trim();
    // #70（B）：纯问答轮跳过二次 LLM 调用——agent 正文本身就是完整答案。
    // #75：纯问答轮**不再产出报告卡**（返回 null）——此前把正文塞进 overview 产卡，
    // 导致同一段话「正文 + 总结卡」出现两次（用户反馈重复）。答案即正文，无需再复述一遍。
    if (!this.needsLlmSummary()) {
      return this.buildDirectAnswerSummary(userQ, this.collectFinalAnswer(), outcome);
    }
    // #186/#187：输入改为「执行处逐条记账」的全量事实清单；预算由模型窗口推导，不写死条数。
    const budgetChars = this.summaryInputBudgetChars();
    const facts = this.buildRoundFactsText(budgetChars);
    // #31：终态提示——取消/中断时明确要求 LLM 不要谎报"已完成"
    const outcomeHint =
      outcome === "cancelled"
        ? "\n注意：本轮任务被用户**中途取消**，请在 overview 中如实说明「本轮未跑完/已取消」，不要把未完成的步骤写成已完成。"
        : outcome === "error"
          ? "\n注意：本轮任务**因错误中断**，请在 overview 中如实说明中断原因，并把未完成的部分列入 sections。"
          : "";
    const finalAnswer = this.collectFinalAnswer(Math.floor(budgetChars * 0.4));
    const prompt = [
      "你是墨坊的工程助理。下面是一轮任务的【事实清单】（由系统在执行处逐条记录：每次工具调用、每个计划步骤、每个文件改动）。",
      "请基于这份清单产出本轮的执行报告。**只输出 JSON**（不要代码块围栏、不要额外解释）：",
      '{ "overview": "本轮完整报告（markdown）",',
      '  "sections": [{ "severity": "ok|critical|major|minor", "title": "分节标题", "detail": "该节内容（markdown）" }],',
      '  "decisions": ["需要用户拍板或下一步要做的事"] }',
      "overview 的要求：",
      "  · 这是给人看的交付报告，**允许并鼓励使用 markdown**：标题、列表、表格、代码块、加粗都可以；",
      "  · **不设字数上限**：篇幅由本轮体量决定，简单的事两三句即可，复杂任务写到你认为讲清楚为止；",
      "  · 必须写清三件事：做了什么（按阶段/步骤）、得到什么结果（带具体文件名、路径、数字）、结论与风险；",
      "  · 可以引用事实清单里的命令、文件、数据，但不要整段照抄「最终答复」——那是同一轮的另一份呈现；",
      "  · 清单里标注「已压缩」的部分只知道首尾，**不要推测中间细节**；",
      "  · 不要写成纯流水账（如「调用了 N 次工具」），要用「做了什么 → 得到什么 → 意味着什么」串起来。",
      "sections 的要求：",
      "  · 分节由你按本轮内容自选（例如「改动明细」「验证结果」「遗留问题」「风险」），不套固定模板；",
      "  · 有失败/报错必须单列一节并写清原因与影响；有需要用户拍板的事项必须同时写进 decisions。",
      "【禁止编造】只能依据事实清单与最终答复作答，清单里没有的信息写「记录中未体现」。",
      outcomeHint,
      "",
      `用户本轮的问题：\n${userQ || "(未记录)"}`,
      "",
      facts,
      finalAnswer ? `\n■ 最终答复（完整原文）\n${finalAnswer}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    let raw = "";
    // #105：流式打字机——边收边从「不完整 JSON」中增量抽取 overview 片段，仅把「新增部分」回传 onDelta，
    // 前端把增量追加到 pending 卡 overview，形成逐字浮现效果。最终仍走 parseRoundSummary 解析完整 JSON。
    let lastOverviewLen = 0;
    try {
      const stream = await this.provider.chat([{ role: "user", content: prompt }], {
        model: this.model,
        // #154：思考模型（qwen3 系等）会先烧 reasoning token 再出正文，1800 会在思考阶段就耗尽
        // → 正文零输出（2026-10-15 19:38 轮实证：总结卡退化为「已完成：<问题复读>」）。
        // #187：预算改为可配置（AgentLoopConfig.summaryMaxTokens，默认 8192），长报告可调高。
        maxTokens: this.summaryMaxTokens,
        temperature: 0.2,
      });
      for await (const chunk of stream) {
        if (chunk.content) {
          raw += chunk.content;
          if (onDelta) {
            const part = this.extractPartialOverview(raw);
            if (part && part.length > lastOverviewLen) {
              onDelta(part.slice(lastOverviewLen));
              lastOverviewLen = part.length;
            }
          }
        }
      }
    } catch (err) {
      // #99：真正的「网络/API/解析异常」才回落本地兜底；正常慢请求已在上层 await 完整返回。
      console.warn("[AgentLoop] summarizeRound 调 LLM 失败（网络/API/解析异常），回落本地兜底:", (err as Error)?.message || err);
      return this.buildLocalRoundSummary(userQ, outcome);
    }
    // 【#154 真修复·空返回防御】思考模型会把 max_tokens 烧在 reasoning_content 上、正文一个字未生成
    // 就被截断（finish=length 且 content 恒空）。此时 parseRoundSummary 的空串兜底会产出
    // 「已完成：<用户问题复读>」的假总结卡（2026-10-15 19:38 轮实证）。raw 为空视同 LLM 总结失败，
    // 回落 buildLocalRoundSummary（优先用 agent 真实答复归纳），绝不产假卡。
    if (!raw.trim()) {
      console.warn(
        "[AgentLoop] summarizeRound LLM 返回空正文（思考模型 token 耗尽/无正文输出），回落本地兜底总结"
      );
      return this.buildLocalRoundSummary(userQ, outcome);
    }
    return this.parseRoundSummary(raw, userQ, outcome);
  }

  /** 单行摘要：压掉换行、超长截断（仅用于「目标」这类展示字段） */
  private oneLine(text: string, max = 80): string {
    const t = (text || "").replace(/\s+/g, " ").trim();
    return t.length > max ? t.slice(0, max) + "…" : t;
  }

  /**
   * #186：长文本压缩 —— 保留首尾并显式标注省略量。
   *
   * 不是「按条数丢事实」，而是对单条超长文本做首尾保留：模型能看到开头结论、结尾结论，
   * 以及中间被压缩了多少字，从而不会把「没看到」误当成「没发生」。
   */
  private compressLong(text: string, head = 600, tail = 200): string {
    const t = (text || "").replace(/\r\n/g, "\n").trim();
    // head=Infinity 表示该档不压缩（#187 预算足够时走这一档，输出原文进总结）
    if (!Number.isFinite(head) || t.length <= head) return t;
    // tail=0 走「只留头部」分支：`slice(-0)` 等于整串，会把压缩变成空操作
    if (tail <= 0) {
      return `${t.slice(0, head)}\n…（后段 ${t.length - head} 字已压缩）…`;
    }
    if (t.length <= head + tail) return t;
    return `${t.slice(0, head)}\n…（中段 ${t.length - head - tail} 字已压缩）…\n${t.slice(-tail)}`;
  }

  /** 从工具入参里挑一个「人看得懂的目标」（路径 / 命令首行 / pattern / url） */
  private toolFactTarget(req: Record<string, unknown> | undefined): string {
    const p = (req || {}) as Record<string, unknown>;
    const cand =
      p.path ?? p.file_path ?? p.filePath ?? p.command ?? p.pattern ?? p.query ?? p.url ?? p.cwd;
    if (typeof cand !== "string" || !cand.trim()) return "";
    return this.oneLine(cand.split("\n")[0], 80);
  }

  /**
   * #193：把目录/项目画像注入 system prompt（每个会话实例只注入一次）。
   * 与会话记忆、全局用户画像相互独立；读取或注入失败都不影响主流程。
   */
  private injectDirectoryProfile(): void {
    if (this.directoryProfileInjected) return;
    this.directoryProfileInjected = true;
    try {
      const text = renderDirectoryProfileForPrompt(this.workspacePath);
      if (!text) return;
      const sys = this.messages[0];
      if (sys && typeof sys.content === "string") sys.content += "\n\n" + text;
    } catch {
      /* 项目画像读取失败非致命 */
    }
  }

  /**
   * #193：把本轮事实沉淀进目录画像。
   *
   * 只取「改动的文件」与「bash 命令」，规则化提炼技术栈/常用命令；不调 LLM、失败不影响主流程。
   */
  private recordDirectoryProfile(): void {
    try {
      if (!this.workspacePath) return;
      const commands = this.roundToolFacts
        .filter((f) => f.toolName === "bash")
        .map((f) => String((f.request as Record<string, unknown>)?.command ?? ""))
        .filter((c) => !!c.trim());
      const files = this.roundFileFacts.map((f) => f.path);
      if (!commands.length && !files.length) return;
      recordDirectoryRound(this.workspacePath, { commands, files });
    } catch {
      /* 画像沉淀失败不影响主流程 */
    }
  }

  /**
   * #187：总结输入的字符预算 —— 由**模型窗口**推导，不再写死条数/字数。
   *
   * 中文字符按 ~1.5 字符/token 保守估算，只占用窗口的 55%（其余留给 system、历史与输出）。
   * 默认 32k 窗口 ≈ 27k 字；用户把上下文窗口调到 128k 时预算同步涨到 ~105k 字。
   */
  private summaryInputBudgetChars(): number {
    // 1 token ≈ 1.5 字符（中文为主，保守），只用其中 55%，其余留给 system prompt、历史与模型输出。
    // 下限 4000 字只保证「极窄窗口也还能写点东西」，不会反过来超过窗口。
    return Math.max(4000, Math.floor(this.maxContextTokens * 1.5 * 0.55));
  }

  /**
   * #186/#187：构造轮末总结的输入 —— 全量事实清单。
   *
   * 旧实现是 `this.messages` 的「最近 24 条 × 单条 1000 字」，步骤一多前面的调用整条消失。
   * 现在事实在执行处逐条记账：**每一次工具调用、每个计划步骤、每个文件改动都在清单里**。
   * 超出窗口预算时按档收紧「单条输出的首尾保留量」，而不是删除条目（#187）。
   */
  private buildRoundFactsText(budgetChars = Number.POSITIVE_INFINITY): string {
    // 档位从宽到紧：第 0 档不压缩（预算装得下就原文进总结），之后逐档收紧单条保留量。
    // 每一档都保留全部条目，只改单条输出/入参的保留量（#187）。
    const tiers = [
      { outHead: Number.POSITIVE_INFINITY, outTail: 0, errHead: Number.POSITIVE_INFINITY, reqMax: Number.POSITIVE_INFINITY },
      { outHead: 600, outTail: 200, errHead: 300, reqMax: 300 },
      { outHead: 300, outTail: 100, errHead: 200, reqMax: 220 },
      { outHead: 160, outTail: 0, errHead: 120, reqMax: 140 },
      // 骨架档：只留「谁·做了什么·成败·错误首行」，不贴输出正文
      { outHead: 0, outTail: 0, errHead: 120, reqMax: 80 },
    ];
    // #188：预算有限且原始输出总量远超预算时，直接跳过「不压缩档」——
    // 否则每次轮末都要对 MB 级 write_file 入参做一次完整 JSON.stringify，纯属浪费。
    let startTier = 0;
    if (Number.isFinite(budgetChars)) {
      // 粗估「不压缩档」的原始体量：输出正文 + write_file/edit 这类大字段（不 stringify，避免无谓开销）
      const rawOut = this.roundToolFacts.reduce((n, f) => {
        const p = (f.request || {}) as Record<string, unknown>;
        const bigReq =
          (typeof p.content === "string" ? p.content.length : 0) +
          (typeof p.newContent === "string" ? p.newContent.length : 0) +
          (typeof p.oldContent === "string" ? p.oldContent.length : 0);
        return n + (f.response?.output?.length ?? 0) + bigReq;
      }, 0);
      if (rawOut > budgetChars * 2) startTier = 1;
    }

    let text = this.renderRoundFacts(tiers[startTier]);
    if (text.length <= budgetChars) return text;
    for (const tier of tiers.slice(startTier + 1)) {
      text = this.renderRoundFacts(tier);
      if (text.length <= budgetChars) return text;
    }
    // 极端情况（数千次调用）：如实标注截断，不假装完整
    return this.compressLong(text, Math.floor(budgetChars * 0.7), Math.floor(budgetChars * 0.3));
  }

  /** 按给定档位渲染事实清单（#187：档位只影响单条保留量，不影响条目数） */
  private renderRoundFacts(tier: {
    outHead: number;
    outTail: number;
    errHead: number;
    reqMax: number;
  }): string {
    const lines: string[] = [
      "【本轮事实清单】（系统逐条记录：每次工具调用、每个步骤、每个文件改动都在，不按对话条数丢弃）",
    ];

    const steps = this.roundPlan?.steps ?? [];
    if (steps.length) {
      lines.push("", `■ 计划步骤（共 ${steps.length} 步）`);
      steps.forEach((s, i) => {
        lines.push(`${i + 1}. [${s.status ?? "pending"}] ${s.description}`);
      });
    }

    if (this.roundToolFacts.length) {
      const failed = this.roundToolFacts.filter((f) => f.status !== "success").length;
      lines.push("", `■ 工具调用（共 ${this.roundToolFacts.length} 次，失败 ${failed} 次）`);
      this.roundToolFacts.forEach((f, i) => {
        const label = f.status === "success" ? "成功" : f.status === "timeout" ? "超时" : "失败";
        const target = this.toolFactTarget(f.request);
        const stepTitle = this.roundToolStepTitles.get(f.id);
        lines.push(
          `${i + 1}. [${label}] ${f.toolName}` +
            `${target ? ` · ${target}` : ""}（${(f.durationMs / 1000).toFixed(1)}s）` +
            `${stepTitle ? ` · 步骤「${this.oneLine(stepTitle, 40)}」` : ""}`,
        );
        const reqText = this.oneLine(JSON.stringify(f.request ?? {}), tier.reqMax);
        if (reqText && reqText !== "{}") lines.push(`   入参：${reqText}`);
        if (f.status !== "success") {
          lines.push(
            `   错误：${this.compressLong(f.response?.error || "（无错误信息）", tier.errHead, Math.min(tier.errHead, 100))}`,
          );
        } else if (tier.outHead > 0) {
          const out = this.compressLong(f.response?.output || "", tier.outHead, tier.outTail);
          if (out) lines.push(`   结果：${out}`);
        }
      });
    }

    if (this.roundFileFacts.length) {
      lines.push("", `■ 文件改动（${this.roundFileFacts.length} 个）`);
      for (const f of this.roundFileFacts) {
        const op = f.operation === "create" ? "新建" : f.operation === "delete" ? "删除" : "修改";
        lines.push(`- ${op} ${f.path} +${f.additions} −${f.deletions}`);
      }
    }

    if (lines.length === 1) {
      lines.push("", "（本轮没有工具调用与文件改动）");
    }
    return lines.join("\n");
  }

  /**
   * #61：抽取「本轮 agent 最终答复正文」作为总结的第一手事实源。
   *
   * #186：上限由 6000 提到 24000 —— 报告本来就是最终交付物，6000 字会把长篇报告砍掉大半；
   * 超限时按**段落**保留首尾（而不是截掉开头），并在拼接处标注压缩量。
   *
   * #105：只收集「当前轮」（从最后一条 user 消息起）的 assistant 正文，
   * 避免单 session 跨多轮复用时把旧轮结论混进本轮事实源。
   *
   * @returns 拼接后的最终答复文本；无有效正文时返回空串
   */
  private collectFinalAnswer(maxChars = 24000): string {
    let start = 0;
    for (let i = this.messages.length - 1; i >= 0; i--) {
      if (this.messages[i].role === "user") {
        start = i;
        break;
      }
    }
    const answers: string[] = [];
    // 从后往前取「当前轮内」的 assistant 正文，直到累积超过预算（保留最新的、最贴近最终结论的部分）
    for (let i = this.messages.length - 1; i >= start; i--) {
      const m = this.messages[i];
      if (m.role !== "assistant") continue;
      const c = typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "");
      const text = (c || "").trim();
      if (!text) continue;
      answers.unshift(text);
      if (answers.join("\n\n").length >= maxChars) break;
    }
    const joined = answers.join("\n\n").trim();
    // 超限：保留首尾各一半（开头往往是结论摘要，结尾是最终交付），中间显式标注压缩量
    return joined.length > maxChars
      ? this.compressLong(joined, Math.floor(maxChars / 2), Math.floor(maxChars / 2))
      : joined;
  }

  /**
   * #70（B）/ #75：纯问答轮的「结果报告」——**不调 LLM，且不产出报告卡**（返回 null）。
   *
   * 适用场景：本轮无任何工具调用（如「你叫什么」「解释一下 X」）。agent 的正文本身
   * 就是完整答案，再做一次 LLM 归纳既慢又会把它复述/劣化（#61 已实证）。
   * #75 变更：此前把正文塞进 overview 产卡 → 同一段话「正文 + 总结卡」出现两次（用户反馈重复）。
   * 现改为**返回 null**，由调用链（server emitRoundSummary / 前端 composeFinalSummary）跳过产卡，
   * 答案即上方正文，不再重复。
   *
   * 例外：取消/异常中断时仍需一张卡如实说明终态（此时有「过程」可报），故保留卡片。
   *
   * @param userQ 本轮用户问题（终态卡片正文缺失时的兜底文案）
   * @param answer agent 最终答复正文（仅作终态卡片素材；正常完成时不产卡）
   * @param outcome 终态，取消/中断时补一条如实说明
   * @returns 正常完成返回 null（不产卡）；取消/中断返回带终态说明的 TaskSummary
   */
  private buildDirectAnswerSummary(
    userQ: string,
    answer: string,
    outcome: "done" | "cancelled" | "error" = "done",
  ): TaskSummary | null {
    // #75：正常完成的纯问答轮不产卡——答案即正文，卡片只会造成重复。
    if (outcome === "done") return null;
    const stats = this.computeRoundStats();
    const body = (answer || "").trim();
    const prefix = outcome === "cancelled" ? "（已取消）" : "（异常中断）";
    const overview = body
      ? `${prefix}${body}`
      : `${prefix}${userQ ? `已完成本轮对话：${userQ}` : "本轮对话已完成。"}`;
    const sections: TaskSummary["sections"] = [];
    if (outcome === "cancelled") {
      sections.push({ severity: "minor", title: "本轮已取消", detail: "任务被用户中途取消，未跑完全部步骤。" });
    } else {
      sections.push({ severity: "critical", title: "本轮异常中断", detail: "任务执行过程中出现错误，未能正常结束。" });
    }
    return { overview, stats, sections, outcome };
  }

  /** 把模型输出解析为 TaskSummary（容忍 ```json 围栏与多余文字；失败则用原文当 overview） */
  /**
   * #105：从「仍在流式累积、尚未完整」的 JSON 文本中增量抽取 overview 片段。
   *
   * 模型按 `{"overview":"...","sections":[...],"decisions":[...]}` 顺序生成，overview 字段最靠前，
   * 故可一边生成一边露出。返回 null 表示尚未出现可显示的 overview 片段。
   * 对未闭合的 JSON 字符串做「去残缺转义 + 补闭合引号」的容错解析，避免流式中间态抛错。
   */
  private extractPartialOverview(raw: string): string | null {
    const keyIdx = raw.indexOf('"overview"');
    if (keyIdx < 0) return null;
    const colon = raw.indexOf(":", keyIdx);
    if (colon < 0) return null;
    const q = raw.indexOf('"', colon);
    if (q < 0) return null;
    let s = raw.slice(q + 1);
    // 已出现闭合引号：直接完整解析
    if (s.endsWith('"')) {
      try {
        return JSON.parse('"' + s) as string;
      } catch {
        /* 退化到下方容错分支 */
      }
    }
    // 未闭合：去掉可能残缺的尾部转义，补一个闭合引号后解析
    s = s.replace(/\\+$/, "");
    try {
      return JSON.parse('"' + s + '"') as string;
    } catch {
      return null;
    }
  }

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
    // #187：JSON 解析失败时，模型多半是直接写了 markdown 报告 —— 不再砍到 800 字
    // （输出长度已由 summaryMaxTokens 约束，这里再截就是自相矛盾）
    const plain = raw.trim();
    return {
      overview: plain || (userQ ? `已完成：${userQ}` : "本轮对话已完成"),
      stats,
      sections: [],
      outcome,
    };
  }

  /**
   * 统计本轮工具调用次数与失败次数。
   *
   * #42-2 修复：旧实现「success/failed 难从消息精确判定，统一记 done」→ failed 恒为 0，
   * 工具全失败时汇总卡也显示「失败 0」，与事实不符。
   * 现改为优先读 `roundToolStats`（工具执行处按 result.success 实时记账，权威）；
   * 若该轮未经 run()（如 executePlan 子循环未重置），回退按 messages 里的 tool_calls 计数。
   */
  private computeRoundStats(): TaskSummary["stats"] {
    // 权威来源：本轮工具执行处的实时记账
    if (this.roundToolStats.total > 0) {
      const { total, failed } = this.roundToolStats;
      return { total, done: total - failed, failed, skipped: 0 };
    }
    // 回退：按本轮 assistant 消息上的 tool_calls 计数（失败数未知，记 0）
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
    _userQ: string,
    outcome: "done" | "cancelled" | "error" = "done",
  ): TaskSummary {
    const stats = this.computeRoundStats();
    const prefix =
      outcome === "cancelled" ? "（已取消）" : outcome === "error" ? "（异常中断）" : "";
    // #232 审核修正：#99「兜底卡必须塞入真实答复」与 #231/P06「不重复正文」相冲突。
    // 本轮以 #231/P06 为准 —— 正文已完整渲染在上方，卡片只保留状态与统计，
    // 不再复述 answer（否则同一段总结在页面上出现两次）。
    // _userQ 形参保留仅为兼容既有调用签名；answer 不再取值，也省掉一次正文拼接开销。
    const sections: TaskSummary["sections"] = [];
    // #231/P06：LLM 归纳失败时，正文（answer）已经完整渲染在上方。
    // 旧实现把 answer 前 400/800 字再抄进兜底卡 → 同一段总结出现两次，
    // 且异常轮末尾还会重复出现「完成·本轮答复」。这里改为**只留状态与统计**，
    // 卡片退化成一行说明，完整内容一律指向上方正文（与 #75「不产卡/不复述正文」同口径）。
    if (stats.total > 0) {
      sections.push({ severity: "ok", title: "执行动作", detail: `共调用 ${stats.total} 次工具` });
    }
    if (outcome === "cancelled") {
      sections.push({ severity: "minor", title: "本轮已取消", detail: "任务被用户中途取消，未跑完全部步骤。" });
    } else if (outcome === "error") {
      sections.push({ severity: "critical", title: "本轮异常中断", detail: "任务执行过程中出现错误，未能正常结束。" });
    }
    const stateText = outcome === "cancelled" ? "本轮已取消" : outcome === "error" ? "本轮异常中断" : "本轮对话已结束";
    return {
      overview: `${prefix}${stateText}；模型未返回结构化归纳，完整内容见上方对话正文。`,
      stats,
      sections,
      outcome,
      // #186：明确标注「非模型归纳」，前端据此显示「未归纳」，不再与真总结混同
      unsummarized: true,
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
  private async executeWithTimeout(
    toolName: string,
    params: Record<string, unknown>,
    contextMessages?: Message[],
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
    // §18.6.1 H1：为每个工具调用建立独立 AbortController，透传给工具（如 bash 子进程 kill）；
    // 超时或 cancel() 时 abort，确保底层资源被释放而非永久阻塞。
    const toolAbort = new AbortController();
    this.activeToolAbort = toolAbort;
    // #238 工具返回预算联动：只对检索类工具注入当前上下文占用快照。
    // 这样 search_history 能在「生成结果前」按剩余窗口收缩，而不是等结果入窗后
    // 被 trimMessages() 整条保留/丢弃（后者无法压缩单条工具消息）。
    let contextBudget: { maxTokens: number; currentTokens: number } | undefined;
    if (toolName === "search_history") {
      try {
        contextBudget = {
          maxTokens: this.maxContextTokens,
          currentTokens: await this.provider.countTokens(contextMessages ?? this.messages, this.model),
        };
      } catch {
        contextBudget = undefined; // 计数失败时工具回退到自身字符硬预算，不影响主流程
      }
    }
    const execPromise = Promise.race([
      this.toolRegistry.execute(toolName, params, {
        workspacePath: this.workspacePath,
        sessionId: this.sessionId,
        provider: this.provider,
        model: this.model,
        contextBudget,
        signal: toolAbort.signal,
        onFileChanged: (path, operation, oldContent, newContent) => {
          this.pendingFileChanges.push({ path, operation, oldContent, newContent });
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => {
            toolAbort.abort(); // 超时即中断底层工具（kill 子进程等）
            reject(new Error(`工具 ${toolName} 执行超时（${this.toolTimeout / 1000}s）`));
          },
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
        // 工具结束（无论成败/超时）后清掉当前控制器引用，避免误伤后续工具
        if (this.activeToolAbort === toolAbort) this.activeToolAbort = null;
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
      // #179：响应比登记先到（早于本 Promise 执行）时，直接消费暂存响应，不再等超时
      const early = this.earlyInterruptResponses.get(interruptId);
      if (early) {
        this.earlyInterruptResponses.delete(interruptId);
        resolve(early);
        return;
      }
      this.pendingInterrupts.set(interruptId, { resolve, stepId, event });
      // #163：action=wait 或 timeout<=0 → 不挂定时器，一直等待用户决定（此前 10 分钟硬编码不可配置）。
      // #246（扫描 P0-3/P0-4）：但「一直等」在无应答通道/页面刷新不回时=永久挂死（agent 实例、
      // runPromises、pendingInterrupts 永不释放，会话再也无法开新任务）。改为 wait 走硬上限
      // （默认 30 分钟，可配置），超时按与 decline 相同的「拒绝」口径解锁，不再永久 pending。
      const timeoutMs =
        this.interruptTimeoutAction === "wait" || this.interruptTimeoutMs <= 0
          ? this.interruptHardTimeoutMs
          : this.interruptTimeoutMs;
      if (timeoutMs > 0) {
        const timer = setTimeout(() => {
          if (this.pendingInterrupts.has(interruptId)) {
            this.pendingInterrupts.delete(interruptId);
            this.interruptTimers.delete(interruptId);
            reject(new Error(`中断 ${interruptId} 等待用户响应超时`));
          }
        }, timeoutMs);
        this.interruptTimers.set(interruptId, timer);
      }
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
    if (!entry) {
      // #179：不再静默丢弃——暂存起来，等 awaitInterrupt 登记时立即消费。
      // 上限 64：远超单轮并发中断数（同一时刻业务上只有 1 个），遗弃 id 也不会无限占内存。
      if (this.earlyInterruptResponses.size >= 64) {
        const oldest = this.earlyInterruptResponses.keys().next().value;
        if (oldest !== undefined) this.earlyInterruptResponses.delete(oldest);
      }
      this.earlyInterruptResponses.set(interruptId, resp);
      return false;
    }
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
   * 委派一个子任务给子代理（功能 D）。
   *
   * 生成 taskId 后交 SubagentManager 后台启动一个「弱化」AgentLoop；返回 taskId 供
   * `awaitSubagents` 挂起等待。子代理完成后由管理者调用 `resumeFromSubagent` 注入结果并唤醒主代理。
   * 复用 HITL 的「generator 挂起-唤醒」同源机制（awaitInterrupt/resolveInterrupt），不另造异步原语。
   *
   * @param task 子任务描述（goal / 允许工具 / 工作区等）
   * @returns 子任务 id（回传锚点）
   */
  delegate(task: SubagentTask): string {
    const id = task.taskId || `sub_${this.genId()}`;
    task.taskId = id;
    subagentManager.spawn(task, this);
    return id;
  }

  /**
   * 挂起主代理，等待一组子代理完成（功能 D）。
   *
   * 返回 Promise 在全部子代理结果到达时被 resolve；若某 id 在此之前已完成，则幂等直接返回缓存结果。
   * 调用方（executePlan 委派分支）以 `await this.awaitSubagents([id])` 的方式挂起 generator，
   * 子代理完成时 `resumeFromSubagent` 注入结果并 resolve，generator 随即继续。
   *
   * @param taskIds 待等待的子任务 id 列表
   */
  async awaitSubagents(taskIds: string[]): Promise<SubagentResult[]> {
    // 总超时兜底：防止子代理异常未回调导致主代理 generator 永久挂起
    const overallTimeoutMs = 10 * 60 * 1000; // 10 分钟
    return Promise.all(
      taskIds.map(
        (id) =>
          new Promise<SubagentResult>((resolve) => {
            const existing = this.subagentResults.get(id);
            if (existing) {
              resolve(existing);
              return;
            }
            // 已进入取消态：立即以取消结果解除挂起
            if (this.aborted) {
              resolve({ taskId: id, success: false, summary: "已取消", error: "任务已取消" });
              return;
            }
            const timer = setTimeout(() => {
              this.subagentWaiters.delete(id);
              resolve({ taskId: id, success: false, summary: "等待超时", error: "子代理等待超时" });
            }, overallTimeoutMs);
            // 用包装函数登记等待：resumeFromSubagent / cancel 触发时先清超时再 resolve
            this.subagentWaiters.set(id, (r: SubagentResult) => {
              clearTimeout(timer);
              resolve(r);
            });
          }),
      ),
    );
  }

  /**
   * 子代理完成时由 SubagentManager 调用：注入结果、从等待集移除、唤醒挂起的主代理（功能 D）。
   *
   * @param taskId 子任务 id
   * @param result 子代理压缩后的结果
   * @returns 是否成功解锁等待（id 不存在返回 false）
   */
  resumeFromSubagent(taskId: string, result: SubagentResult): boolean {
    this.subagentResults.set(taskId, result);
    const waiter = this.subagentWaiters.get(taskId);
    if (waiter) {
      this.subagentWaiters.delete(taskId);
      waiter(result);
    }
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
   * #182：是否有挂起等待用户响应的中断。
   * 供后端在做「会另起一条执行流」的动作（如单步重跑）前互斥判断：
   * 授权卡的意义是拿到用户的决定，卡片还挂着就放新流程进去，等于绕过这道授权。
   */
  hasPendingInterrupt(): boolean {
    return this.pendingInterrupts.size > 0;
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
   * #61：递归脱敏工具入参（字符串值过 filterCredentials），供授权卡安全展示。
   * 只处理一层对象/数组（工具入参结构均为浅层），避免深递归性能开销。
   */
  private sanitizeParams(params: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(params ?? {})) {
      if (typeof v === "string") out[k] = this.filterCredentials(v);
      else if (Array.isArray(v)) out[k] = v.map((x) => (typeof x === "string" ? this.filterCredentials(x) : x));
      else out[k] = v;
    }
    return out;
  }

  /**
   * #61：从工具入参提炼「关键命令 / 路径」的人类可读摘要，供授权卡突出显示。
   * 让用户一眼看到「到底要执行什么命令/改哪个文件」，而不是只看到一句泛泛的风险说明。
   * 返回空串表示该工具无突出的单一命令（此时授权卡回退为展示完整入参 JSON）。
   */
  private extractCommandPreview(toolName: string, params: Record<string, unknown>): string {
    const cmd = typeof params.command === "string" ? params.command : "";
    if (toolName === "bash" && cmd) return this.filterCredentials(cmd);
    const path =
      typeof params.path === "string"
        ? params.path
        : typeof params.filePath === "string"
          ? params.filePath
          : typeof params.file_path === "string"
            ? params.file_path
            : "";
    if (path && /^(delete_file|write_file|edit_file|read_file|list_files)$/.test(toolName)) {
      return this.filterCredentials(path);
    }
    return "";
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
        return prefix + "该命令可能不可逆地删除或破坏数据（完整命令见上方「将执行」区域）";
      if (/\bgit\s+push\b.*--force/.test(cmd))
        return prefix + "git push --force 会覆盖远端历史，可能导致他人提交丢失";
      if (/\bchmod\b|\bchown\b/.test(cmd))
        return prefix + "该命令将修改文件权限/归属，可能影响系统或应用运行";
      return prefix + "即将在终端执行命令（完整命令见上方「将执行」区域）";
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
    const qList = this.buildAskQuestions(params);
    const interruptId = `it_ask_${this.genId()}`;
    const interruptEvent: AgentEvent = {
      type: "interrupt",
      interruptId,
      stepId,
      planId,
      kind: "batch",
      title: qList.length > 1 ? `Agent 需要你确认（${qList.length} 项）` : (qList[0]?.question || "Agent 需要你的决定"),
      message: qList.length > 1 ? "请依次回答以下问题" : undefined,
      questions: qList,
      total: qList.length,
    };
    yield interruptEvent;

    let resp: InterruptResponse;
    try {
      resp = await this.awaitInterrupt(interruptId, stepId, interruptEvent);
    } catch {
      // #57：同步广播中断卡关闭（超时兜底），前端据此关闭 ask 卡与占位
      yield { type: "interrupt_closed", interruptId, message: "等待响应超时", auto: true } as AgentEvent;
      // 超时/断线：不永久挂起，以占位回答继续，交由 LLM 决定如何收场
      resp = {
        kind: "batch",
        answers: qList.map((q) => ({ qid: q.qid, kind: q.kind, text: "[用户未在时限内回应]" })),
      };
    }
    const items: AskResolvedItem[] = [];
    const reflowParts: string[] = [];
    for (const q of qList) {
      const a = resp.kind === "batch"
        ? resp.answers.find((x) => x.qid === q.qid)
        : undefined;
      const text = this.renderAnswer(q, a);
      reflowParts.push(`Q: ${q.question}\nA: ${text}`);
      items.push({
        qid: q.qid,
        kind: q.kind,
        question: q.question,
        answerText: text,
        supplement: q.supplement,
        options: q.options,
      });
    }
    const reflowText = `[用户回答（ask_user）]\n${reflowParts.join("\n\n")}`;
    const reflow: Message = { role: "user", content: reflowText };
    this.messages.push(reflow);
    if (extraSink) extraSink.push(reflow);
    // 能力 B 轨迹：交互式问答也留痕（对标第三方 agent 的「交互式问答」时间线节点）——
    // 问题 + 用户回答成对落库，步骤视图里与深度思考/操作执行同层展示。
    yield this.buildTrace({
      turn: this.traceTurnSeq,
      stepId,
      kind: "interrupt",
      question: qList.map((q) => q.question).join("\n"),
      answer: items.map((it) => `Q: ${it.question}\nA: ${it.answerText}`).join("\n"),
      total: qList.length,
    });
    yield { type: "ask_resolved", interruptId, items };
    return { success: true, output: reflowParts.join("\n\n") };
  }

  /** #47 由工具入参构造批量问题列表（含缺省补充题，F3） */
  private buildAskQuestions(params: Record<string, unknown>): InterruptQuestion[] {
    const rawQuestions = Array.isArray(params.questions) ? params.questions : [];
    const base: Array<Record<string, unknown>> = rawQuestions.length
      ? (rawQuestions as Array<Record<string, unknown>>)
      : [{
          question: String(params.question || "需要你的确认"),
          options: params.options,
          allowCustom: params.allowCustom,
          inputType: params.inputType,
        }];
    const supplement = params.supplement === undefined ? true : !!params.supplement;
    const list: InterruptQuestion[] = [];
    base.forEach((raw, i) => {
      const question = String(raw.question || "");
      const opts = Array.isArray(raw.options)
        ? (raw.options as unknown[]).map((o) => String(o)).filter((s) => s.trim())
        : [];
      const allowCustom = raw.allowCustom === undefined ? true : !!raw.allowCustom;
      const mask = String(raw.inputType || "text") === "password";
      const kind: "choice" | "input" = opts.length > 0 ? "choice" : "input";
      // #239：仅在选择题上透传多选标记；无选项的 input 题不参与
      const multiple = kind === "choice" ? !!raw.multiple || !!params.multiple : false;
      list.push({
        qid: `q${i}`,
        kind,
        question,
        multiple: kind === "choice" ? multiple : undefined,
        options: kind === "choice" ? opts.map((label, j) => ({ id: `opt_${j}`, label })) : undefined,
        allowCustom: kind === "choice" ? allowCustom : undefined,
        mask: kind === "input" ? mask : undefined,
        placeholder: kind === "input" ? "请输入" : undefined,
        supplement: !!raw.supplement,
      });
    });
    if (supplement) {
      list.push({
        qid: `q${list.length}`,
        kind: "input",
        question: "还有什么需要补充的吗？（可选）",
        supplement: true,
        placeholder: "可补充任何背景 / 偏好 / 约束，留空也可提交",
      });
    }
    return list;
  }

  /** #47 批量答案渲染（对照 renderResponse）：选项显 label（自定义显原文），输入显原文，补充题加前缀 */
  private renderAnswer(
    q: InterruptQuestion,
    a: { kind: "choice" | "input"; optionId?: string; optionIds?: string[]; text?: string } | undefined,
  ): string {
    if (!a) return "[用户未在时限内回应]";
    if (q.kind === "choice") {
      // #239 多选：把所有勾选的 label 拼成「用户选择：A、B、C」，便于 LLM 精确理解
      if (a.optionIds && a.optionIds.length > 0 && q.options) {
        const labels = a.optionIds
          .map((id) => q.options!.find((o) => o.id === id)?.label)
          .filter((s): s is string => !!s);
        if (labels.length) return `用户选择（多选）：${labels.join("、")}`;
      }
      if (a.optionId && q.options) {
        const opt = q.options.find((o) => o.id === a.optionId);
        if (opt) return `用户选择：${opt.label}`;
      }
      if (a.text) return `用户选择（其他）：${a.text}`;
      return "[用户已响应]";
    }
    const txt = a.text && a.text.length > 0 ? a.text : "[已填写]";
    return q.supplement ? `补充：${txt}` : txt;
  }

  /**
   * #169 · L2：bash 命令的路径围栏门（与文件工具 `resolveSafePath` 同一条边界）。
   *
   * 放在权限门**之前**：凭据文件与越界路径属于「边界」问题，任何权限预设（含全自动档）都不该跳过；
   * 而权限门管的是「这条命令危不危险」，两者判定维度不同。
   *
   * 两类裁决：
   *  - `protected`：命中凭据/密钥黑名单 → 硬拒，不给授权机会（避免「LLM 问到用户就顺手批」），
   *    确需访问由用户显式设 MOFORGE_ALLOW_CREDENTIAL_ACCESS=1（旧 AI_TOOL_ALLOW_CREDENTIAL_ACCESS 兼容）；
   *  - `outside`：解析后落在工作目录之外 → 弹授权卡，批准后 `approve()` 写入**会话级 allowlist**。
   *    由于 WorkspaceAuthorizer 的 allowlist 按 sessionId 全局共享，文件工具随后命中同一份记录，
   *    于是「一次授权、全链路一致」，不会出现 bash 放行而 read_file 照旧拒绝的割裂。
   *
   * @returns true 继续执行（含放行与已授权），false 已被拒绝（tool 消息与 tool_end 已回填）
   */
  private async *gateBashPath(
    toolName: string,
    params: Record<string, unknown>,
    stepId?: string,
    planId?: string,
    toolCallId?: string,
    extraSink?: Message[],
  ): AsyncGenerator<AgentEvent, boolean, unknown> {
    if (toolName !== "bash") return true;
    const command = typeof params.command === "string" ? params.command.trim() : "";
    if (!command) return true;

    const guard = guardBashCommand(command, this.workspacePath, this.sessionId);
    if (guard.ok) return true;

    // —— 凭据类：硬底线，直接回填失败让 LLM 改道（不产生可点击的授权卡）——
    if (guard.kind === "protected") {
      const denyText =
        `错误: 命令涉及受保护凭据路径 ${guard.path}（命中规则 ${guard.pattern}），已被安全策略拒绝。`
        + "如确需访问，请由用户在宿主环境设置 MOFORGE_ALLOW_CREDENTIAL_ACCESS=1 后重试；请勿尝试绕过。";
      const denyMsg = { role: "tool" as const, tool_call_id: toolCallId ?? "", content: denyText };
      this.messages.push(denyMsg);
      if (extraSink) extraSink.push(denyMsg);
      yield {
        type: "tool_end",
        toolCallId: toolCallId ?? "",
        toolName,
        result: { success: false, output: "", error: `受保护凭据路径拒绝：${guard.path}` },
      } as AgentEvent;
      return false;
    }

    // —— 越界类：走 HITL 授权卡（复用 awaitInterrupt / 超时兜底 / 响应回流，不另造异步原语）——
    const auth = new WorkspaceAuthorizer(this.workspacePath, this.sessionId);
    // #171：本会话内已拒过的路径不再重复弹卡（与 #163 的「一次超时刷屏 34 条」同类问题）
    if (auth.isDenied(guard.path)) {
      yield* this.rejectBashPath(guard.path, toolName, toolCallId, extraSink, "本会话内此前已拒绝该路径，不再重复询问");
      return false;
    }
    if (!this.interruptCapable || this.permissionPreset === "autonomous") {
      // 无人值守：不能挂起等卡。边界也不因「全自动」而放开——全自动档仍是边界内全自动。
      const why =
        this.permissionPreset === "autonomous"
          ? "当前为全自动档（无人值守），跨工作目录访问不自动放行"
          : "当前运行环境没有中断应答通道（CLI / 子代理），无法弹出授权卡";
      yield* this.rejectBashPath(guard.path, toolName, toolCallId, extraSink, why);
      return false;
    }
    const interruptId = `it_path_${toolName}_${this.genId()}`;
    const interruptEvent: AgentEvent = {
      type: "interrupt",
      interruptId,
      stepId,
      planId,
      kind: "confirm",
      title: "授权访问工作目录外的路径",
      message:
        `即将执行的命令涉及工作目录外的路径：${guard.path}。`
        + "批准后，本会话内该路径及其子路径对文件工具与 bash 一并放行。",
      riskLevel: "risky",
      impact: `目标路径：${guard.path}\n当前工作目录：${this.workspacePath}`,
      toolName,
      commandPreview: command,
      // 不给「记住此授权」勾选框：approve 只在本会话/本进程内有效，重启即失效，
      // 长期放行请让用户在「当前工作空间」添加受信任目录，或设置 MOFORGE_ALLOWED_DIRS
      // （旧 AI_TOOL_ALLOWED_DIRS 兼容；这里的勾选框只管本会话，做不了持久化，故不给假开关）
      allowRemember: false,
    };
    yield interruptEvent;

    let resp: InterruptResponse;
    try {
      resp = await this.awaitInterrupt(interruptId, stepId, interruptEvent);
    } catch {
      // 与工具门同口径：超时/断线广播关闭事件，避免授权卡永驻、点击无效
      yield { type: "interrupt_closed", interruptId, message: "等待响应超时", auto: true } as AgentEvent;
      resp = { kind: "confirm", approved: false, reason: "等待响应超时" };
    }

    // 记忆回流（G9）：把授权结果写回对话，下一轮 LLM 能知道是被批准还是被拒绝
    const reflowText = this.renderResponse(resp);
    this.messages.push({ role: "user", content: reflowText });
    if (extraSink) extraSink.push({ role: "user", content: reflowText });

    const approved = resp.kind === "confirm" && resp.approved;
    if (!approved) {
      const why =
        resp.kind === "confirm" && resp.reason ? `用户拒绝授权：${resp.reason}` : "用户拒绝授权";
      // 记入会话级拒绝表：LLM 重试同一条命令时不再反复弹卡（#163 级联刷屏的同类解法）
      auth.deny(guard.path);
      yield* this.rejectBashPath(guard.path, toolName, toolCallId, extraSink, why);
      return false;
    }

    // 批准后写入会话 allowlist（approve 内部会撤销同路径的历史拒绝记录）
    auth.approve(guard.path);
    return true;
  }

  /**
   * #171：统一回填「路径被拒」的三件产物（tool 消息 + tool_end + 返回 false），
   * 让 LLM 拿到可读原因并改道，同时避免拒绝分支在四个调用点各写一遍。
   */
  private *rejectBashPath(
    guardPath: string,
    toolName: string,
    toolCallId?: string,
    extraSink?: Message[],
    why = "",
  ): Generator<AgentEvent, false, unknown> {
    const denyText = `错误: 命令涉及工作目录外的路径 ${guardPath}，已被拒绝${why ? `（${why}）` : ""}。` +
      `如确需放行，请由用户批准授权卡、在当前工作空间的「受信任目录」中添加该目录、`
      + `或设置环境变量 MOFORGE_ALLOWED_DIRS（冒号分隔绝对目录），或把文件放进当前工作目录。`;
    const msg = { role: "tool" as const, tool_call_id: toolCallId ?? "", content: denyText };
    this.messages.push(msg);
    if (extraSink) extraSink.push(msg);
    yield { type: "tool_end", toolCallId: toolCallId ?? "", toolName,
      result: { success: false, output: "", error: denyText } } as AgentEvent;
    return false;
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
    /** #7 修复：透传被中断 tool call 的真实 id，拒绝时回填的 tool 消息与 tool_end 事件必须携带匹配的 tool_call_id，
     *  否则 OpenAI 协议下 tool 消息无对应 tool_call 会触发 400 / 孤儿消息 */
    toolCallId?: string,
  ): AsyncGenerator<AgentEvent, boolean, unknown> {
    // #169：路径围栏先于权限门 —— 边界问题不因权限预设而跳过（非 bash 工具直接返回放行）
    const pathProceed = yield* this.gateBashPath(
      toolName,
      params,
      stepId,
      planId,
      toolCallId,
      extraSink,
    );
    if (!pathProceed) return false;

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

    // #176 复查修正：没有应答通道的环境（CLI 不处理 interrupt、子代理丢弃事件）不能挂起等卡。
    // MCP 工具自 #176 起 requiresApproval=true，若不在此收敛，CLI / 子代理每调一次 MCP 就会冻结
    // interruptTimeoutMs（action=wait 时永久）——与 #171 的 bash 路径卡同类，只是这条走权限门。
    // 结果与超时后按拒绝处理完全一致，只是不再白等 10 分钟。
    if (!this.interruptCapable) {
      const why = `需要用户确认工具 ${toolName}，但当前运行环境没有中断应答通道（CLI / 子代理）`;
      const denyText = `错误: ${why}。请改在 Web/桌面端执行，或在设置页把该工具细项设为「允许」。`;
      const denyMsg = { role: "tool" as const, tool_call_id: toolCallId ?? "", content: denyText };
      this.messages.push(denyMsg);
      if (extraSink) extraSink.push(denyMsg);
      yield {
        type: "tool_end",
        toolCallId: toolCallId ?? "",
        toolName,
        result: { success: false, output: "", error: why },
      } as AgentEvent;
      return false;
    }

    const interruptId = `it_tool_${toolName}_${this.genId()}`;
    // #61：把「待执行工具 + 完整入参 + 关键命令摘要」结构化下发，授权卡可直接展示具体命令。
    // 此前只把命令拼进 impact 且 slice(0,60)，用户「知道要删却看不到删的是什么」。
    // 密钥类入参经 filterCredentials 递归脱敏后再下发。
    const safeParams = this.sanitizeParams(params);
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
      // #61：结构化下发工具名 / 脱敏入参 / 关键命令摘要，供授权卡展示「具体要执行什么」
      toolName,
      params: safeParams,
      commandPreview: this.extractCommandPreview(toolName, params),
      // 前端据此决定是否渲染「记住此授权」勾选框（cautious/strict/硬底线下不给假开关）
      allowRemember: decision.trustEligible,
    };
    yield interruptEvent;
    let resp: InterruptResponse;
    try {
      resp = await this.awaitInterrupt(interruptId, stepId, interruptEvent);
    } catch {
      // #57：同步广播中断卡关闭（超时兜底），避免授权卡永驻、点击无效
      yield { type: "interrupt_closed", interruptId, message: "等待响应超时", auto: true } as AgentEvent;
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
        tool_call_id: toolCallId ?? "",
        content: `错误: 用户拒绝执行工具 ${toolName}${resp.reason ? `：${resp.reason}` : ""}`,
      };
      this.messages.push(rejectMsg);
      if (extraSink) extraSink.push(rejectMsg);
      yield {
        type: "tool_end",
        toolCallId: toolCallId ?? "",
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

      // ① 偏好提炼（LLM）：try 包裹，任何解析/网络失败都不影响「用户提问」记忆的沉淀
      // （问题6 修复：此前一旦 LLM 未返回干净 [..] JSON 即整段静默 return，导致画像恒为 0）
      let extracted: Array<{ text?: string }> = [];
      try {
        const prompt = buildPreferenceExtractPrompt(transcript);
        const result = await this.provider.chat([{ role: "user", content: prompt }], {
          model: this.model,
          maxTokens: 300,
        });
        let raw = "";
        for await (const chunk of result) {
          if (chunk.content) raw += chunk.content;
        }
        extracted = this.parsePreferenceItems(raw);
      } catch {
        /* 偏好提炼失败非致命 */
      }
      for (const it of extracted) {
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

      // ② 保证「用户提问」记忆始终沉淀（问题6：用户期望记忆面板据其「问题 + 反馈」做画像；
      //    仅依赖脆弱的 LLM JSON 提取会让面板恒为 0。此处直接记录本轮最新用户问题，
      //    使跨会话画像至少包含「用户问过什么」，与中断反馈/偏好共同构成完整画像）。
      const q = (this.lastUserMessage || "").trim();
      if (q.length > 3 && q !== this.lastRecordedQuestion) {
        this.lastRecordedQuestion = q;
        this.recordUserProfile("user_question", q);
      }
    } catch {
      /* 偏好提炼失败非致命，不影响主流程 */
    }
  }

  /**
   * 从 LLM 输出中尽力解析偏好数组（问题6 修复：兼容多种非规范输出）。
   * 支持：纯 JSON 数组、```json 围栏包裹、前后夹杂说明文字、对象包裹数组（{items:[...]} / {preferences:[...]}）。
   * 解析失败返回空数组（不影响「用户提问」记忆的沉淀）。
   */
  private parsePreferenceItems(raw: string): Array<{ text?: string }> {
    if (!raw) return [];
    const s = raw.replace(/```json/gi, "").replace(/```/g, "").trim();
    const tryParse = (str: string): Array<{ text?: string }> | null => {
      try {
        const v = JSON.parse(str);
        if (Array.isArray(v)) return v as Array<{ text?: string }>;
        if (v && Array.isArray((v as any).items)) return (v as any).items;
        if (v && Array.isArray((v as any).preferences)) return (v as any).preferences;
      } catch {
        /* ignore */
      }
      return null;
    };
    const whole = tryParse(s);
    if (whole) return whole;
    const arrMatch = s.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      const fromArr = tryParse(arrMatch[0]);
      if (fromArr) return fromArr;
    }
    const objMatch = s.match(/\{[\s\S]*\}/);
    if (objMatch) {
      const fromObj = tryParse(objMatch[0]);
      if (fromObj) return fromObj;
    }
    return [];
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
    // #58 成本真实化:token 累计（真实 usage 优先）与轮次统计一并重置
    this.costInputTokens = 0;
    this.costOutputTokens = 0;
    this.costRounds = 0;
    this.costMeasuredRounds = 0;
    // #42-2：计划模式同样按「一次用户提问 = 一轮」重置工具成败记账
    this.roundToolStats = { total: 0, failed: 0 };
    // #186：事实清单同轮重置
    this.roundToolFacts = [];
    this.roundFileFacts = [];
    this.roundPlan = plan;
    this.roundToolStepTitles.clear();
    // #189：空转检测同轮重置
    this.noProgressTurns = 0;
    this.lastToolSignature = "";

    // #187：单步轮次跟随全局上限 —— 全局设 0（不限）时单步同样不设上限；
    // 否则至少保留 8 轮（单步内常有「读-改-验」多轮），且不小于全局上限。
    const maxStepTurns = this.maxTurns > 0 ? Math.max(8, this.maxTurns) : Number.POSITIVE_INFINITY;
    const maxRetries = 3;
    const maxAlternativeRetries = 1;
    const completedStepSummaries: Array<{ title: string; summary: string }> = [];

    // 1. 确保初始化（与 run() 共用，见 ensureInitialized）：system prompt + 项目规则 + MCP/RAG 工具 + 历史注入
    await this.ensureInitialized();
    // #193：计划模式不经过 run() 的注入分支，这里补一次目录画像注入
    this.injectDirectoryProfile();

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
    // #104：计划模式同样生成会话内唯一 roundId（与 run() 一致），供前端按此分组
    this.currentRoundId = this.genUuid();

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
    const stepDeferCount = new Map<string, number>();
    for (let i = 0; i < plan.steps.length; i++) {
      const step = plan.steps[i];

      if (step.dependencies?.length) {
        const depSteps = step.dependencies
          .map((depId) => plan.steps.find((s) => s.id === depId))
          .filter(Boolean) as PlanStep[];
        // 依赖指向不存在的步骤（孤儿依赖）→ 永远无法满足
        const missingDep = step.dependencies.some(
          (depId) => !plan.steps.find((s) => s.id === depId),
        );
        const allCompleted = depSteps.every((s) => s.status === "completed");
        const anyFailed = depSteps.some(
          (s) => s.status === "failed" || s.status === "skipped",
        );
        if (missingDep || anyFailed) {
          // #15 修复：依赖缺失/前置已失败-跳过 → 本步无法完成，标记失败并继续后续步骤，
          // 不再用 break 静默丢弃所有剩余步骤（含可独立执行的步骤）
          step.status = "failed";
          yield {
            type: "task_step",
            planId: plan.id,
            stepId: step.id,
            stepIndex: i,
            status: "failed",
            detail: missingDep
              ? "依赖的步骤不存在（孤儿依赖）"
              : "前置依赖步骤失败/被跳过，本步骤无法满足依赖",
          };
          continue;
        }
        if (!allCompleted) {
          // 依赖仍未完成：移到队尾等待前置完成；用 deferCount 防成环，
          // 超过阈值（疑似循环依赖）则标记失败并继续，绝不 break 丢步骤
          const key = step.id;
          stepDeferCount.set(key, (stepDeferCount.get(key) || 0) + 1);
          if ((stepDeferCount.get(key) || 0) > plan.steps.length) {
            step.status = "failed";
            yield {
              type: "task_step",
              planId: plan.id,
              stepId: step.id,
              stepIndex: i,
              status: "failed",
              detail: "依赖成环：前置步骤始终未完成，疑似循环依赖",
            };
            continue;
          }
          plan.steps.push(plan.steps.splice(i, 1)[0]);
          i--;
          continue;
        }
      }

      // === 功能 D：子代理委派分支 ===
      // 委派型步骤：主代理不直接执行，转交弱化子代理后台运行；主代理在此挂起，
      // 子代理完成后由 SubagentManager 调 resumeFromSubagent 唤醒（复用 HITL 同源的挂起-唤醒机制）。
      // 子代理工具集已被管理者按 riskLevel 过滤（排除 dangerous）且不面向用户，故跳过本步 HITL 确认。
      if (step.delegateable) {
        const subLabel = step.description;
        const subTaskId = `sub_${this.genId()}`;
        yield {
          type: "subagent_status",
          taskId: subTaskId,
          status: "pending",
          label: subLabel,
          stepId: step.id,
          planId: plan.id,
        } as AgentEvent;
        this.delegate({
          taskId: subTaskId,
          parentStepId: step.id,
          description: subLabel,
          goal: `${step.description}\n${step.expectedOutcome || ""}`,
          workspacePath: this.workspacePath,
        });
        yield {
          type: "subagent_status",
          taskId: subTaskId,
          status: "running",
          label: subLabel,
          stepId: step.id,
          planId: plan.id,
        } as AgentEvent;
        // 挂起主代理，等待子代理完成（generator 在此暂停，子代理完成时唤醒）
        const [subResult] = await this.awaitSubagents([subTaskId]);
        step.status = subResult.success ? "completed" : "failed";
        completedStepSummaries.push({ title: subLabel, summary: subResult.summary });
        yield {
          type: "subagent_status",
          taskId: subTaskId,
          status: subResult.success ? "done" : "failed",
          label: subLabel,
          stepId: step.id,
          planId: plan.id,
          result: subResult.summary,
        } as AgentEvent;
        // #14 修复：子代理成功/失败合并为【单条】 task_step（原实现失败时会下发两条 task_step）
        yield {
          type: "task_step",
          planId: plan.id,
          stepId: step.id,
          stepIndex: i,
          status: step.status,
          result: subResult.summary,
          detail: subResult.success ? undefined : `子代理执行失败: ${subResult.error || "未知错误"}`,
        } as AgentEvent;
        if (subResult.success) {
          this.recordTaskStep(plan.id, step, this.sessionId, "completed");
        }
        // 子代理失败：已如实上报（含失败原因），不伪造成功；降级为继续剩余步骤（不拖垮整体，§6 风险）
        continue;
      }

      // Q1 修复：计划模式每步开始也实时下发上下文占用（仅重算 total，段分布复用上次 compose 缓存），
      // 避免计划执行期间上下文条冻结。
      if (this.contextComposer) {
        try {
          const planTotal = await this.provider.countTokens(this.messages, this.model);
          const prev = this.lastContextBreakdown ?? {};
          const bd: Record<string, number> = { ...prev, total: planTotal };
          this.lastContextBreakdown = bd;
          yield {
            type: "context_info",
            metadata: {
              topicsReferenced: this.lastContextTopics,
              turnsRetrieved: this.lastContextTurns,
              tokenBreakdown: bd,
              measured: this.lastMeasuredUsage,
              calibration: { factor: this.calibFactor, samples: this.calibSamples },
            },
          } as AgentEvent;
        } catch {
          /* countTokens fallback */
        }
      }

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
          // #61 步骤级授权：结构化下发「这一步要做什么」，供授权卡在无具体工具命令时也能清晰展示
          // （步骤可能调用多个工具，此处给不出单一命令；展示步骤描述 + 预期产出 + 危险等级）。
          stepPreview: {
            index: i + 1,
            description: step.description,
            expectedOutcome: step.expectedOutcome,
            safety: step.safety,
          },
        };
        yield interruptEvent;
        let resp: InterruptResponse;
        try {
          resp = await this.awaitInterrupt(interruptId, step.id, interruptEvent);
        } catch {
          // #57：同步广播中断卡关闭（超时兜底），避免确认卡永驻、点击无效
          yield { type: "interrupt_closed", interruptId, message: "等待响应超时", auto: true } as AgentEvent;
          // #163：pause_only —— 超时不把该步判为拒绝，仅暂停计划并保留步骤状态，用户回来可继续
          if (this.interruptTimeoutAction === "pause_only") {
            yield {
              type: "task_pause",
              planId: plan.id,
              stepId: step.id,
              reason: "interrupt_timeout",
              message: "等待授权超时，计划已暂停（该步骤未被拒绝，可继续）",
            } as AgentEvent;
            this.state = { ...this.state, status: "paused" };
            return;
          }
          // decline（默认，保持旧行为）：超时按拒绝处理，避免 generator 永久挂起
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
          // #163：剩余步骤仍逐个置 skipped（任务面板与落库状态必须正确），
          // 但**不再逐步下发 detail** —— 旧实现在 35 步计划上一次超时会在 240ms 内
          // 刷出 34 条「用户拒绝前序步骤，计划已暂停」文本进对话区（前端对每条 detail 都 appendText）。
          // 说明文字收敛到下方 task_pause.message，只出现一次。
          for (let j = i + 1; j < plan.steps.length; j++) {
            const remaining = plan.steps[j];
            remaining.status = "skipped";
            yield {
              type: "task_step",
              planId: plan.id,
              stepId: remaining.id,
              stepIndex: j,
              status: "skipped",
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
        // #190：每次尝试重置空转计数 —— 否则上一步/上次尝试的无进展会累计到本次，
        // 导致「刚开局就抛错」，把重试变成直接失败。
        this.noProgressTurns = 0;
        this.lastToolSignature = "";
        // §18.6.1 H1: 用户在步骤流式期间取消 → 立即终止整个计划，不再进入下一步/重试
        if (this.aborted) {
          // #16 修复：补齐取消前可能残缺的 assistant(tool_calls)→tool 配对，避免历史残缺/协议违规
          this.sealToolCallPairs();
          // 记忆补漏：计划被取消时 executePlan 会直接 return（不产 task_done），
          // 原先这里完全不写会话记忆 → 计划模式「记忆恒 0」。此处补索引。
          await this.indexTurnMemory(completedStepSummaries.map((s) => s.summary).join("\n"));
          // P0 修复（会话切回卡「进行中」）：计划取消 return 前必须落终态，
          // 否则 state 残留 'acting' → isRunning() 恒 true → 切回会话扫光条永驻。
          this.state = { ...this.state, status: "done" };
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
          // #16 修复：补齐取消前可能残缺的 assistant(tool_calls)→tool 配对，避免历史残缺/协议违规
          this.sealToolCallPairs();
          // 记忆补漏：计划被取消时 executePlan 会直接 return（不产 task_done），
          // 原先这里完全不写会话记忆 → 计划模式「记忆恒 0」。此处补索引。
          await this.indexTurnMemory(completedStepSummaries.map((s) => s.summary).join("\n"));
          // P0 修复（会话切回卡「进行中」）：补落终态，避免 isRunning() 恒 true。
          this.state = { ...this.state, status: "done" };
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

      // §10.7 成本透明:累计输入字符；#58 起同时缓存本步估算（校准分母 + 兜底累计）并计轮次
      this.costInputChars += JSON.stringify(this.messages).length;
      this.costRounds++;
      this.lastPromptEstimate = await this.provider.countTokens(this.messages, this.model);
      const roundEstimatedInput = this.lastPromptEstimate;
      const roundOutCharsStart = this.costOutputChars;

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
      const stepReqMeta = this.provider.getRequestMeta(this.messages, {
        model: this.model,
        tools: tools.length > 0 ? tools : undefined,
      });
      yield this.buildTrace({
        turn: traceTurn,
        stepId: step.id,
        kind: "llm_request",
        model: this.model,
        toolsCount: tools.length,
        promptPreview: this.filterCredentials(JSON.stringify(this.messages).slice(0, 2000)),
        requestMeta: stepReqMeta
          ? {
              ...stepReqMeta,
              bodyPreview: stepReqMeta.bodyPreview
                ? this.filterCredentials(stepReqMeta.bodyPreview.slice(0, 4000))
                : undefined,
            }
          : undefined,
      });
      let turnUsage: { promptTokens?: number; completionTokens?: number; cacheReadTokens?: number } | undefined;
      // #287：本次 LLM 响应的顶层元数据，随 llm_response 轨迹落库。
      let turnResponseMeta: { id?: string; model?: string; created?: number } | undefined;

      try {
        for await (const chunk of this.retryChat(
          this.messages,
          tools.length > 0 ? tools : undefined,
          3,
          this.abortController?.signal,
        )) {
          if (chunk.responseMeta) turnResponseMeta = chunk.responseMeta;
          if (chunk.content) {
            fullContent += chunk.content;
            // #58:补上输出字符累计（原计划子循环漏计输出，成本恒缺输出项）
            this.costOutputChars += chunk.content.length;
            yield { type: "text", content: this.filterCredentials(chunk.content) };
          }
          if (chunk.toolCalls && chunk.toolCalls.length > 0) {
            finalToolCalls = chunk.toolCalls;
          }
          // §10.7 成本透明:Provider 返回真实用量则采用（#58 成本真实化 + 校准因子 EMA）
          if (chunk.usage) {
            turnUsage = chunk.usage;
            this.costMeasuredRounds++;
            this.costInputTokens +=
              (chunk.usage.promptTokens ?? 0) > 0
                ? chunk.usage.promptTokens!
                : roundEstimatedInput;
            this.costOutputTokens +=
              (chunk.usage.completionTokens ?? 0) > 0
                ? chunk.usage.completionTokens!
                : Math.round((this.costOutputChars - roundOutCharsStart) / 4);
            if (this.lastPromptEstimate > 0 && (chunk.usage.promptTokens ?? 0) > 0) {
              const ratio = chunk.usage.promptTokens! / this.lastPromptEstimate;
              this.calibFactor = Math.min(5, Math.max(0.2, this.calibFactor * 0.7 + ratio * 0.3));
              this.calibSamples++;
            }
            this.lastMeasuredUsage = {
              promptTokens: chunk.usage.promptTokens ?? 0,
              completionTokens: chunk.usage.completionTokens ?? 0,
              ...(chunk.usage.cacheReadTokens
                ? { cachedTokens: chunk.usage.cacheReadTokens }
                : {}),
            };
          }
          // §18.6.1 H1: 流式期间取消立即结束本步
          if (this.aborted) break;
        }
        // #58:本步未回传真实 usage → 按估算补累计（输入按本步估算、输出按 字符/4）
        if (!turnUsage) {
          this.costInputTokens += roundEstimatedInput;
          this.costOutputTokens += Math.round((this.costOutputChars - roundOutCharsStart) / 4);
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
        responseMeta: turnResponseMeta,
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

      // #189：本步内本轮进展标记（空转检测用）
      let stepTurnHadSuccess = false;
      let stepTurnHadFileChange = false;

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
          undefined,
          tc.id,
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

        // #42-2：计划模式工具成败同样记账（超时已在上方 catch 归一为 success=false，口径一致）
        this.roundToolStats.total += 1;
        if (!toolResult.success) this.roundToolStats.failed += 1;
        // #189：空转检测标记
        if (toolResult.success) stepTurnHadSuccess = true;
        // #186：逐次调用留痕（带步骤归属，总结能说清「哪一步里做了什么、成败如何」）
        this.roundToolFacts.push({
          id: tc.id,
          toolName,
          request: params,
          response: toolResult,
          status: toolResult.success ? "success" : "error",
          durationMs: Date.now() - toolStart,
          timestamp: new Date().toISOString(),
        });
        this.roundToolStepTitles.set(tc.id, step.description);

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
          // #189：本步本轮有文件改动 = 有进展
          stepTurnHadFileChange = true;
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

      // #189：步骤内空转硬门 —— 连续 N 轮无进展则中止本步（由 executePlan 走失败/重试逻辑）
      {
        const turnSig = finalToolCalls
          .map((tc) => `${tc.function.name}:${tc.function.arguments}`)
          .join("|");
        if (this.noteTurnProgress(turnSig, stepTurnHadSuccess, stepTurnHadFileChange)) {
          throw new Error(
            `连续 ${MAX_NO_PROGRESS_TURNS} 轮没有实际进展（无文件改动、无新的工具结果），已中止该步骤`,
          );
        }
      }
    }

    return {
      summary: this.filterCredentials(finalOutput.slice(0, 200)) || `步骤 ${stepIndex + 1} 完成`,
      output: this.filterCredentials(finalOutput),
    };
  }

  /**
   * #16 修复：取消/异常退出前，补齐 assistant(tool_calls) 缺失的 tool 结果消息。
   * 场景：取消发生在「assistant 已入队工具调用、但工具结果未入队」之间，会造成历史残缺、
   * 且违反 OpenAI「每个 tool_call 必须有对应 tool 消息」协议 → 重开会话报错。
   * 此处为缺失的 tool_call_id 补一条占位 tool 消息，使历史始终协议完整。
   */
  private sealToolCallPairs(): void {
    const paired = new Set<string>();
    for (const m of this.messages) {
      const tcid = (m as any).tool_call_id;
      if (m.role === "tool" && tcid) paired.add(tcid);
    }
    for (let i = 0; i < this.messages.length; i++) {
      const m = this.messages[i];
      const tcs = (m as any).tool_calls;
      if (m.role === "assistant" && Array.isArray(tcs)) {
      // splice 插在对应 assistant 之后（而非 push 到末尾），避免制造 tool 消息顺序倒置
      let insertAt = i + 1;
      const missing: { id: string }[] = [];
      for (const tc of tcs as Array<{ id?: string }>) {
        if (tc.id && !paired.has(tc.id)) {
          missing.push({ id: tc.id });
          paired.add(tc.id);
        }
      }
      for (let k = missing.length - 1; k >= 0; k--) {
        this.messages.splice(insertAt, 0, {
          role: "tool",
          tool_call_id: missing[k].id,
          content: "[操作已取消] 用户中止了本次执行，该工具调用未执行。",
        } as any);
      }
      }
    }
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
