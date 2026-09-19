/**
 * Agent 循环相关类型（AgentState / AgentEvent / 中断协议 / 计划步骤与执行记录）
 */

import type { ContentBlock } from "./llm";
import type { RiskLevel, ToolResult } from "./tool";

export interface AgentState {
  turns: number;
  maxTurns: number;
  status: "idle" | "thinking" | "acting" | "done" | "error" | "paused"; // Agent 循环状态机：空闲/思考/行动/完成/出错/暂停
}

export type AgentEvent =
  | { type: "text"; content: string }
  | {
      type: "tool_start";
      toolCallId: string;
      toolName: string;
      params: Record<string, unknown>;
      riskLevel: RiskLevel;
      requiresApproval: boolean;
    }
  | { type: "tool_end"; toolCallId: string; toolName: string; result: ToolResult }
  | { type: "tool_approval_request"; message: string }
  | { type: "error"; message: string }
  | { type: "done"; cancelled?: boolean }
  | {
      type: "context_info";
      metadata: {
        topicsReferenced: string[];
        turnsRetrieved: number[];
        tokenBreakdown: Record<string, number>;
      };
    }
  // Task plan events
  | { type: "task_plan"; planId: string; steps: TaskPlanStep[] }
  | { type: "task_plan_confirm"; planId: string; stepsCount: number }
  | {
      type: "task_step";
      planId: string;
      stepId: string;
      stepIndex: number;
      status: "running" | "completed" | "failed" | "skipped";
      detail?: string;
      result?: string;
      /** 重试次数（0 表示首次尝试，>0 表示第 N 次重试；前端 TaskStepNode 据此展示「重试 N」，L1/§18.6.9） */ retryCount?: number;
    }
  | { type: "task_pause"; planId: string; stepId: string; reason: string; message: string }
  | { type: "task_done"; planId: string; status?: string; summary?: string | TaskSummary }
  /** 计划动态调整/再拆分：执行中发现需重排步骤时下发（前端合并刷新任务面板） */
  | { type: "plan_resplit"; planId: string; steps: TaskPlanStep[]; reason?: string }
  /** 规划/步骤推理（G1）：phase='plan' 由 Web 在 planner 后产出；phase='step' 由 core 每步 running 时产出（§4.3.5） */
  | { type: "thinking"; phase: "plan" | "step" | "chat"; stepId?: string; content: string }
  /** 统一中断-恢复（HITL，决策①）：confirm/choice/input 共用一条通道（§4.6） */
  | {
      type: "interrupt";
      interruptId: string;
      stepId?: string;
      planId?: string;
      kind: "confirm" | "choice" | "input";
      title: string;
      message?: string;
      options?: { id: string; label: string }[];
      allowCustom?: boolean;
      mask?: boolean;
      placeholder?: string;
      riskLevel?: "safe" | "risky" | "dangerous";
      /** 高危影响说明（§4.8）：执行该操作可能的不可逆后果，前端红色/琥珀警示 */ impact?: string;
      /**
       * 是否允许勾选「记住此授权」（§4.8.2 信任渐进）。
       * 由 core 按当前权限档位裁决下发：balanced 档的写操作为 true；
       * 硬底线（dangerous）、cautious/strict 档、supervision 强监督场景为 false，
       * 前端据此隐藏勾选框，避免出现"勾了却不生效"的假开关。
       */
      allowRemember?: boolean;
    }
  // ---- 协议预留（§5.1.1）：并行 agent 泳道 / 子任务 / 增量参数 / 进度 / 成本停滞 ----
  // 以下事件当前为「协议预留」——core AgentLoop 为单 agent 串行，尚未 emit；
  // 提前把事件类型钉进协议，供后续多 agent / 可观测性扩展时直接使用，避免协议二次分裂。
  /** 嵌套子任务开始（像 Task agent 派生）；depth 为嵌套层级（0=根），parentStepId 锚定父步骤 */
  | {
      type: "subtask_start";
      subtaskId: string;
      parentStepId?: string;
      name: string;
      summary: string;
      depth: number;
    }
  /** 嵌套子任务结束；status 终态 + 可选结果/错误 */
  | {
      type: "subtask_end";
      subtaskId: string;
      status: "success" | "error" | "cancelled";
      result?: string;
      error?: string;
    }
  /** 工具参数增量（边解析边推，用于长 diff / 大 JSON 的流式预览） */
  | { type: "tool_params_delta"; toolCallId: string; delta: string }
  /** 工具执行中（子命令行脉冲 + 实时输出切片） */
  | {
      type: "tool_progress";
      toolCallId: string;
      stdout?: string;
      stderr?: string;
      exitCode?: number;
      linesEmitted?: number;
    }
  /** 成本透明（§10.7）：每会话累计 token 与估算成本（美元） */
  | {
      type: "cost_update";
      sessionId: string;
      inputTokens: number;
      outputTokens: number;
      estimatedCostUsd: number;
    }
  /** 停滞告警（§10.7）：某步骤超阈值无进展时提示「疑似卡死」 */
  | { type: "stuck_warning"; stepId?: string; stuckSeconds: number; hint: string }
  /** 文件改动（§6.3/§6.10）：文件工具写/改/删后下发，携带 unified diff 供 Inline Diff 逐条 accept/reject */
  | {
      type: "file_changed";
      path: string;
      operation: "create" | "modify" | "delete";
      oldContent: string;
      newContent: string;
      diff: string;
      additions: number;
      deletions: number;
    }
  /** 会话级 Agent 循环轨迹（能力 B）：每轮上下文注入/LLM请求/LLM响应/工具调用各一条，按 sessionId 绑定、可回放 */
  | { type: "trace"; entry: TraceEntry }
  /** #24 用户中途实时补充（运行中指定发送）：core 接收后经 pendingInjections 并入下一轮上下文，令 LLM 重新推理；前端据此即时渲染用户气泡 */
  | { type: "injection"; content: string };

/** 中断种类（confirm 授权 / choice 选项 / input 自由录入，§4.6） */
export type InterruptKind = "confirm" | "choice" | "input";

/** 统一中断请求（core executePlan 发出，等待用户响应，§4.6.2） */
export interface InterruptRequest {
  kind: InterruptKind;
  /** 全局唯一中断 id（回传锚点） */
  interruptId: string;
  /** 锚定任务步骤（V3 树节点渲染） */
  stepId?: string;
  planId?: string;
  /** 给用户看的提问/说明 */
  title: string;
  message?: string;
  /** choice 选项 */
  options?: { id: string; label: string }[];
  /** 选项不足时允许自由录入（场景 C） */
  allowCustom?: boolean;
  /** 凭证/密钥输入（不落明纹、前端掩码） */
  mask?: boolean;
  /** 输入框占位提示 */
  placeholder?: string;
  /** confirm 风险等级 */
  riskLevel?: "safe" | "risky" | "dangerous";
}

/** 用户对一次中断的响应（回传 core，触发记忆回流重推理，§4.6.2） */
export type InterruptResponse =
  | {
      kind: "confirm";
      approved: boolean;
      reason?: string;
      /** 用户勾选「记住此授权」（§4.8.2 信任渐进，仅非危险级生效） */ remember?: boolean;
    }
  | { kind: "choice"; optionId: string }
  | { kind: "input"; text: string };

/**
 * 执行监督策略（§4.8）：控制「关闭/每步/仅危险/逐操作」的中断粒度。
 *
 * 与 `PermissionPreset` 正交：预设决定"默认松紧"，supervision 是用户临时**加强**监督的旋钮。
 * - 'off'：不额外加强，完全由权限预设裁决（计划步骤仅危险级中断）；
 * - 'step'：计划模式每个步骤前确认（默认，工具级仍由预设裁决）；
 * - 'risky-only'：risky 及以上的步骤/工具强制确认（不吃信任缓存）；
 * - 'full'：每个工具调用前都确认（最强，不吃信任缓存）。
 */
export type Supervision = "off" | "step" | "risky-only" | "full";

/**
 * 权限预设档位（§4.8.1 四档杠杆）：决定工具级门禁的默认松紧，是"信任渐进"的主开关。
 *
 * - 'autonomous' 自主：safe/risky 全放行，仅硬底线（dangerous）确认；
 * - 'balanced'  均衡（默认）：写操作（risky）**首次确认**，勾选「记住」后本会话放行；
 * - 'cautious'  谨慎：写操作**每次确认**（不接受「记住」）；
 * - 'strict'    严格：**所有工具**（含只读）每次确认。
 *
 * 硬底线不可被任何档位降级：dangerous（delete_file / git_push 等）永远确认且永不缓存。
 */
export type PermissionPreset = "autonomous" | "balanced" | "cautious" | "strict";

/** 单一权威「计划步骤」类型（根治 steps 路径 as any，§4.1.1） */
export interface TaskPlanStep {
  id: string;
  index: number;
  title: string;
  description: string;
  expectedOutcome?: string;
  safety: "safe" | "risky" | "dangerous";
  complexity: "simple" | "moderate" | "complex";
  dependencies: string[];
  status?: "pending" | "running" | "completed" | "failed" | "skipped";
  /** 嵌套元数据（P1-2）：供前端按 depth/path 递归渲染折叠面板 */
  parentStepId?: string | null;
  depth: number;
  path: string;
  /** 该步规划/执行推理（G1/G2），可选 */
  thinking?: string;
}

/** 结构化任务总结（G4，§4.1.3）：由 Web task_done 分支组装，向后兼容旧端（string） */
export interface TaskSummary {
  overview: string;
  stats: { total: number; done: number; failed: number; skipped: number };
  sections: { severity: "critical" | "major" | "minor" | "ok"; title: string; detail: string }[];
  /**
   * #31：需要用户拍板/下一步的决策项（「结果报告」第三段）。
   * 由轮末 LLM 总结产出；无待决策事项时省略或为空数组。
   */
  decisions?: string[];
  /** #31：本轮终态（done=正常完成 / cancelled=用户取消 / error=异常中断），用于前端标注与总结措辞 */
  outcome?: "done" | "cancelled" | "error";
}

/** @deprecated 历史别名，请改用 TaskPlanStep（字段为其超集） */
export type TaskStepEvent = TaskPlanStep;

export interface IAgentLoop {
  run(userMessage: string | ContentBlock[]): AsyncIterable<AgentEvent>;
  executePlan?(userMessage: string, plan: ExecutionPlan): AsyncIterable<AgentEvent>;
  getState(): AgentState;
}

export interface ExecutionPlan {
  id: string;
  steps: PlanStep[];
  totalComplexity?: number;
  estimatedDuration?: string;
}

export interface PlanStep {
  id: string;
  index: number;
  description: string;
  expectedOutcome: string;
  safety: "safe" | "risky" | "dangerous";
  complexity: "simple" | "moderate" | "complex";
  dependencies: string[];
  status?: "pending" | "running" | "completed" | "failed" | "skipped";
  /** 上级步骤 ID（NULL=一级 Step）；支持任意深度嵌套 */
  parentStepId?: string;
  /** 层级深度：0=一级, 1=二级（子步骤）… */
  depth?: number;
  /** 编号路径：'1' / '1.1' / '1.1.1' */
  path?: string;
  /** 运行期组装的嵌套子步骤（不持久化） */
  children?: PlanStep[];
}

export interface TaskStepRecord {
  id: string;
  title: string;
  description: string;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  safety: "safe" | "risky" | "dangerous";
  complexity: "simple" | "moderate" | "complex";
  dependencies: string[];
  toolCalls: ToolCallRecord[];
  resultSummary: string;
  errorMessage?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface ToolCallRecord {
  id: string;
  toolName: string;
  request: Record<string, unknown>;
  response: ToolResult;
  status: "success" | "error" | "timeout";
  durationMs: number;
  timestamp: string;
}

/**
 * 会话级 Agent 循环轨迹条目（能力 B，§4.1）。
 *
 * 一条记录对应一次「上下文注入 / LLM 请求 / LLM 响应 / 工具调用」。
 * `id` 全局唯一（UUID）；`sessionId` 绑定会话；`turn` 为会话内全局单调轮次（直接模式 / 计划模式子循环共用同一序列）。
 */
export interface TraceEntry {
  /** 轨迹记录 UUID */
  id: string;
  /** 绑定会话 id */
  sessionId: string;
  /** 会话内全局单调轮次（从 1），直接模式与计划模式子循环共用同一序列 */
  turn: number;
  /** 第几轮用户对话（从 1）：一次用户提问触发的一整轮 agent 循环共享同一 round；
   *  计划模式下多个步骤同属一轮。用于前端按"一轮对话"分组展示（§7.2 用户反馈 #5）。
   *  直接模式 / 计划模式均取「当前会话内 user 消息条数」作为 round。 */
  round?: number;
  /** 本轮用户提问原文（随轨迹下发，供前端组头直接展示，避免回退到脱敏后的 promptPreview / 系统提示 JSON） */
  userQuestion?: string;
  /** 计划模式下所属步骤 id；直接模式为 null */
  stepId?: string | null;
  /** 轨迹种类 */
  kind: "context" | "llm_request" | "llm_response" | "tool";
  /** ISO8601 时间戳 */
  ts: string;
  // —— context ——
  /** 系统提示词截断预览（<=2k 字，脱敏） */
  systemPromptPreview?: string;
  /** 召回记忆条数 */
  memoryCount?: number;
  /** 近期消息条数 */
  recentCount?: number;
  /** 上下文 token 拆解（取自 context_info 的 metadata.tokenBreakdown） */
  tokenBreakdown?: {
    recentMessages: number;
    memoryTurns: number;
    systemPrompt: number;
    topicSummaries: number;
    currentMessage: number;
    total: number;
  };
  // —— llm_request ——
  /** 模型标识 */
  model?: string;
  /** 工具数量 */
  toolsCount?: number;
  /** 发给模型的 messages 截断预览（脱敏） */
  promptPreview?: string;
  // —— llm_response ——
  /** 结束原因：stop / tool_calls / length ... */
  finishReason?: string;
  /** 工具调用条数 */
  toolCallsCount?: number;
  /** 模型原文截断预览（脱敏） */
  completionPreview?: string;
  /** 本次调用的 token 用量（层1 单次，§4.4） */
  tokenUsage?: {
    /** 输入（提示）token */
    prompt: number;
    /** 输出（补全）token */
    completion: number;
    /** 合计 = prompt + completion */
    total: number;
    /** 缓存命中（prompt cache read）token 数，Provider 未返回则为 0 */
    cache?: number;
    /** true 表示 Provider 未回传真实 usage，此处为「字符估算」（≈4 字符/token），供 UI 标注区分 */
    estimated?: boolean;
  };
  /** LLM 调用失败时的错误原文（脱敏）；仅 finishReason="error" 时出现（§能力B：失败调用也要留痕，避免右栏只有请求没有响应） */
  error?: string;
  // —— tool ——
  /** 工具名 */
  toolName?: string;
  /** 入参 JSON（脱敏） */
  params?: string;
  /** 出参/错误 JSON（脱敏，截断 4k） */
  result?: string;
  /** 是否成功 */
  success?: boolean;
  /** 耗时（毫秒） */
  durationMs?: number;
  /** 完整记录 JSON（脱敏后），用于存储明细 */
  rawJson?: string;
}

/** 每会话 Token 统计（能力 C 层2，§4.4） */
export interface SessionTokenStat {
  sessionId: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** 该会话 llm_response 条数（= 轮次） */
  turns: number;
  /** 该会话 llm_response 条数 */
  llmCalls: number;
  /** 该会话 tool 条数 */
  toolCalls: number;
  costUsd: number;
}

/** 跨所有会话的 Token 统计（能力 C 层2，§4.4） */
export interface TotalTokenStat {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** distinct session_id 数 */
  sessions: number;
  turns: number;
  llmCalls: number;
  toolCalls: number;
  costUsd: number;
}
