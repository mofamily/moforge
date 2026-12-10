/**
 * WSMessage 类型。
 *
 * 由 code-style-ts 从 `types/index.ts` 拆分（每 interface 一文件）。
 */
import type { TaskPlanStep, TaskSummary, TraceEntry } from "@moforge/core";


export interface WSMessage {
  /** 事件类型：文本、工具起止、错误、确认请求、任务计划/步骤/完成/暂停、上下文提示、文件变更等 */
  type: "text" | "tool_start" | "tool_end" | "error" | "done" | "confirm_required" | "context_hint"
    | "task_plan" | "task_step" | "task_done" | "task_pause" | "file_changed" | "close"

    /** #167：规划期间的流式步骤预览（尚未成为正式计划） */

    | "plan_preview"
    /** 上下文用量统计（P2-7：token 拆解） */
    | "context_usage"
    /** 计划动态调整/再拆分（#113） */
    | "plan_resplit"
    /** 深度思考/规划推理事件（G1，§4.3.5） */
    | "thinking"
    /** 统一中断-恢复（HITL，决策①）：confirm/choice/input 共用（§4.6） */
    | "interrupt"
    /** 中断超时/断线自动关闭（#57，前端据此关闭中断卡，避免卡片永驻） */
    | "interrupt_closed"
    /** 简单任务（有动作 + 不建 plan）执行完成标记，前端展示「简单任务·已完成」 */
    | "task_simple"
    /** 进度占位（问题1/§4.1）：规划等无 text 阶段下发，避免对话区长时间空白 */
    | "progress"
    /** 心跳保活（问题1/§4.1）：长 LLM 调用期间每 5s 一次，前端据此更新「思考线」 */
    | "heartbeat"
    /** 子任务起止（§4.9 并行/嵌套子任务泳道） */
    | "subtask_start" | "subtask_end"
    /** 子代理状态（功能 D）：主代理委派子任务后下发给前端的进度卡片，不阻断主对话流 */
    | "subagent_status"
    /** 工具入参增量流（§6.6 params 流式） */
    | "tool_params_delta"
    /** 工具执行进度（stdout/stderr/退出码增量，§6.6） */
    | "tool_progress"
    /** 成本透明（§10.7）：累计 token 与估算成本 */
    | "cost_update"
    /** 停滞告警（§10.7）：工具执行超阈值无进展 */
    | "stuck_warning"
    /** P0 实时日志流：后端运行时日志（logger 落盘 + 广播），供前端 LogPanel 展示 */
    | "server_log"
    /** 能力 B：Agent 循环轨迹（context / llm_request / llm_response / tool 四类），供前端 TracePanel 回放 */
    | "trace"
    /** 本轮对话结构化总结（问题1：轮末真正调用大模型生成，供前端汇总卡渲染） */
    | "round_summary"
    /** #105：轮末总结流式增量（overview 片段），前端打字机式追加到 pending 卡 */
    | "round_summary_delta"
  /** #47 批量问卷已解决：结构化问答落执行流内联回显 */
  | "ask_resolved"
  /** 队列状态广播（§3.1 队列策略/可见性）：在途 Agent 期间新消息入队/出队/策略变更时下发，前端据此渲染「排队中 N 条」 */
  | "queue_state";
  /** 文本/错误信息内容 */
  content?: string;
  /** 简短标签（如 task_simple 事件的「简单任务已完成」） */
  label?: string;
  /** 子代理任务 id（subagent_status 事件，回传锚点） */
  taskId?: string;
  /** 是否为取消导致的结束（done 事件，H1/§18.6.1）：true 表示用户中途取消，前端不应展示「任务完成」 */
  cancelled?: boolean;
  /** 触发的工具名 */
  toolName?: string;
  /** 工具调用 ID */
  toolCallId?: string;
  /** 工具入参 */
  params?: unknown;
  /** 风险等级（safe/moderate/dangerous） */
  riskLevel?: string;
  /** 是否需要用户确认 */
  requiresApproval?: boolean;
  /** 工具/事件结果 */
  result?: unknown;
  /** 人类可读提示消息 */
  message?: string;
  /** 确认请求 ID（配合 confirm_result 回传） */
  confirmId?: string;
    /** #1209-4：服务端事件全局序号，执行流据此恢复真实因果关系 */
    seq?: number;
  /** 上下文召回提示（已引用轮次/主题） */
  hint?: { label: string; topics: string[]; turnCount: number; keyFactCount: number; recentCount?: number; historyTokens?: number; systemTokens?: number };
  /** 任务计划 ID */
  planId?: string;
  /** 任务步骤列表（权威类型 TaskPlanStep，§4.1.1） */
  steps?: TaskPlanStep[];

  /** #167：规划中的步骤预览项 */
  planPreview?: { index: number; description: string; expectedOutcome?: string }[];
  /** 当前步骤 ID */
  stepId?: string;
  /** 当前步骤序号 */
  stepIndex?: number;
  /** 步骤重试次数（task_step 事件，缓解「一步卡三步」体感） */
  retryCount?: number;
  /** 当前步骤描述 */
  stepDescription?: string;
  /** 状态（pending/running/completed/failed/cancelled 等） */
  status?: string;
  /** 详情 */
  detail?: string;
  /** 暂停/失败原因 */
  reason?: string;
  /** 任务完成总结（string 兼容旧端，TaskSummary 为结构化总结，§4.1.3） */
  summary?: string | TaskSummary;
  /** 深度思考事件阶段（thinking 事件）：plan=规划期，step=步骤期 */
  phase?: 'plan' | 'step';
  /** 心跳时间戳（heartbeat 事件，问题1/§4.1） */
  ts?: number;
  /** 中断 id（interrupt 事件，配合 interrupt_result 回传锚定） */
  interruptId?: string;
  /** 中断种类（confirm 授权 / choice 选项 / input 自由录入 / batch 批量问卷，#47） */
  kind?: 'confirm' | 'choice' | 'input' | 'batch';
  /** 批量问卷（F1）：多题向导，仅 kind="batch" 时存在 */
  questions?: Array<{ qid: string; kind: "choice" | "input"; question: string; options?: { id: string; label: string }[]; allowCustom?: boolean; supplement?: boolean; placeholder?: string }>;
  /** 批量题数（F1） */
  total?: number;
  /** 中断标题（给用户看的提问/说明，interrupt 事件） */
  title?: string;
  /** 选项列表（choice 事件） */
  options?: { id: string; label: string }[];
  /** 选项不足时允许自由录入（对应场景 C） */
  allowCustom?: boolean;
  /** 密码/密钥输入（前端掩码，不回显明文） */
  mask?: boolean;
  /** 输入框占位提示 */
  placeholder?: string;
  /** 高危影响说明（§4.8，dangerous/risky 工具执行前提示用户后果） */
  impact?: string;
  /** #61：从入参提炼的关键命令/路径摘要（bash 的 command、write_file 的 path 等，interrupt/confirm 事件） */
  commandPreview?: string;
  /** #61 步骤级授权：无具体工具命令时下发的步骤描述/预期产出/危险等级（interrupt/confirm 事件） */
  stepPreview?: {
    index?: number;
    description: string;
    expectedOutcome?: string;
    safety?: "safe" | "risky" | "dangerous";
  };
  /** 是否允许「记住此授权」（§4.8.2 信任渐进，由 core 按权限档位裁决） */
  allowRemember?: boolean;
  /** #47 批量问卷已解决：结构化问答条目（落执行流内联回显） */
  items?: Array<{ qid: string; kind: "choice" | "input"; question: string; answerText: string; supplement?: boolean; options?: { id: string; label: string }[] }>;
  /** 任意元数据（如工具调用附加信息） */
  metadata?: Record<string, unknown>;
  /** 发生变更的文件路径 */
  filePath?: string;
  /** 上下文用量统计（context_usage 事件）：按来源拆分的 token 估算 */
  usage?: {
    /** 历史对话占用的 token */
    historyTokens?: number;
    /** 本次检索召回（RAG/记忆）注入的 token */
    retrievedTokens?: number;
    /** 系统提示等固定上下文 token */
    contextTokens?: number;
    /** 上述合计（≈ 单轮请求 prompt token） */
    totalTokens?: number;
    /** 本次召回的历史轮次数量 */
    retrievedTurns?: number;
    /** 本次召回涉及的话题 */
    topics?: string[];
  };

  // ── 子任务（subtask_start/end，§4.9） ──
  /** 子任务 id */
  subtaskId?: string;
  /** 父步骤 id */
  parentStepId?: string;
  /** 子任务/工具名称 */
  name?: string;
  /** 嵌套深度 */
  depth?: number;

  // ── 工具流式（tool_params_delta / tool_progress，§6.6） ──
  /** 工具入参增量文本 */
  delta?: string;
  /** 工具执行标准输出增量 */
  stdout?: string;
  /** 工具执行标准错误增量 */
  stderr?: string;
  /** 工具进程退出码 */
  exitCode?: number;
  /** 已输出行数（截断提示用） */
  linesEmitted?: number;

  // ── 成本透明（cost_update，§10.7） ──
  /** 累计输入 token */
  inputTokens?: number;
  /** 累计输出 token */
  outputTokens?: number;
  /** 估算成本（USD） */
  estimatedCostUsd?: number;
  /** #58:token 口径标注——measured=全部轮次有真实 usage / mixed=部分 / estimated=全部估算 */
  tokensSource?: "measured" | "mixed" | "estimated";

  // ── 停滞告警（stuck_warning，§10.7） ──
  /** 已停滞秒数 */
  stuckSeconds?: number;

  // ── 文件变更（file_changed，§6.10 携带真实 unified diff 供 Inline Diff 逐条 accept/reject） ──
  /** 变更文件路径（相对工作区） */
  path?: string;
  /** 变更类型 */
  operation?: 'create' | 'modify' | 'delete';
  /** 变更前内容 */
  oldContent?: string;
  /** 变更后内容 */
  newContent?: string;
  /** unified diff 文本 */
  diff?: string;
  /** 新增行数 */
  additions?: number;
  /** 删除行数 */
  deletions?: number;
  /** P0 实时日志流（server_log）：日志级别（info/warn/error/debug） */
  level?: string;
  /** P0 实时日志流（server_log）：ISO 时间戳 */
  timestamp?: string;
  /** 能力 B 轨迹条目（trace 事件）：完整 TraceEntry，前端 TracePanel 解析 kind 分栏展示 */
  entry?: TraceEntry;
  /** 本轮对话序号（round_summary 事件锚定前端逐轮容器） */
  round?: number;
  /** 助手消息 id（round_summary / round_summary_delta 事件锚定逐轮容器，前端据此定位/更新对应汇总卡） */
  messageId?: string;

  // ── 队列状态（queue_state，§3.1 队列策略/可见性） ──
  /** 当前会话排队中的消息条数（queue_state 事件） */
  queueDepth?: number;
  /** 当前会话生效的队列策略：serial / drop_oldest / priority / reject（queue_state 事件） */
  queuePolicy?: string;
}