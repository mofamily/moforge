/**
 * WSMessage 类型。
 *
 * 由 code-style-ts 从 `ws.ts` 提取（逻辑与类型分离）。
 */
import type { TaskPlanStep, TaskSummary, InterruptResponse, TraceEntry } from "@moforge/core";
import type { AskResolvedItem } from "./ask-resolved-item";
import type { TrustGrant } from "./trust-grant";

export interface WSMessage {
  /** 事件类型 */
  type:
    | "text" | "tool_start" | "tool_end" | "error" | "done" | "connected"
    | "context_hint"
    | "intent_analyzed" | "plan_created"
    | "confirm_required" | "step_started" | "step_completed" | "step_failed"
    | "execution_completed" | "execution_suggestion"
  | "task_plan" | "task_step" | "task_done" | "task_pause" | "task_plan_confirm" | "file_changed" | "close"

  /** #167：规划期间的流式步骤预览（步骤边生成边下发，替代空面板） */

  | "plan_preview"
  | "task_simple"
  /** 上下文用量统计（P2-7：token 拆解，配合 context_hint 的轮次/主题） */
  | "context_usage"
  /** 轮末总结流式增量（#105：overview 片段打字机下发）——#115 自审补齐抽取遗漏 */
  | "round_summary_delta"
  /** 计划动态调整/再拆分（#113：执行中后端发现需重排步骤时下发） */
  | "plan_resplit"
  /** 深度思考/规划推理事件（G1，§4.3.5） */
  | "thinking"
  /** 统一中断-恢复（HITL，决策①）：confirm/choice/input 共用（§4.6） */
  | "interrupt"
  | "interrupt_closed"
  /** WebSocket 正在尝试自动重连（#113，仅前端内部流转，不持久化） */
  | "reconnecting"
  /** 进度占位（问题1/§4.1）：规划等无 text 阶段下发，避免对话区长时间空白 */
  | "progress"
  /** 心跳保活（问题1/§4.1）：长 LLM 调用期间每 5s 一次，更新「思考线」 */
  | "heartbeat"
  // ---- 协议预留（§5.1.1）：并行 agent 泳道 / 子任务 / 增量参数 / 进度 / 成本停滞 ----
  /** 子代理状态（功能 D）：主代理委派子任务后下发给前端的进度卡片，不阻断主对话流 */
  | "subagent_status"
  /** 嵌套子任务开始（协议预留，后端暂未 emit） */
  | "subtask_start"
  /** 嵌套子任务结束（协议预留） */
  | "subtask_end"
  /** 工具参数增量（协议预留） */
  | "tool_params_delta"
  /** 工具执行中进度（协议预留） */
  | "tool_progress"
  /** 用户主动中断（协议预留，§6.5 三级语义） */
  | "user_interrupt"
  /** 成本透明（协议预留，§10.7） */
  | "cost_update"
  /** 停滞告警（协议预留，§10.7） */
  | "stuck_warning"
  /** 信任管理面板数据回传（§4.8.2）：授权渐进信任列表 */
  | "trust_list"
  /** P0 实时日志流：后端运行时日志（logger 落盘 + 广播），供前端 LogPanel 展示 */
  | "server_log"
  /** 能力 B：Agent 循环轨迹（context / llm_request / llm_response / tool 四类），后端实时下发，前端 TracePanel 回放 */
  | "trace"
  /** 本轮对话结构化总结（问题1：后端轮末真正调用大模型生成，前端写入逐轮容器渲染汇总卡） */
  | "round_summary"
  /** #24 实时注入（运行中指定发送）请求回执：ok=core 是否接受（agent 未运行则 false，前端据此回退入队） */
  | "inject_ack"
  /** #24 用户中途实时补充（运行中指定发送）：core 接收后并入下一轮上下文，前端据此即时渲染用户气泡 */
  | "injection"
  /** #47 批量问卷已解决：结构化问答落执行流内联回显 */
  | "ask_resolved"
  /** 队列状态广播（§3.1 队列策略/可见性）：后端在途 Agent 期间新消息入队/出队/策略变更时下发，前端据此刷新服务端队列策略与深度 */
  | "queue_state"
  /** 文本内容（text 事件） */
  content?: string;
  /** 一次性完整文本标记：非逐 chunk 流式（如计划概要/暂停/总结标记），前端据此不渲染流式光标 */
  final?: boolean;
  /** 工具名称 */
  toolName?: string;
  /** 工具调用 id */
  toolCallId?: string;
  /** 工具入参（JSON 对象） */
  params?: unknown;
  /** 风险等级 */
  riskLevel?: string;
  /** 是否需要用户确认后才执行 */
  requiresApproval?: boolean;
  /** 工具/请求返回结果 */
  result?: unknown;
  /** 错误/提示消息 */
  message?: string;
  /** 确认请求 id（confirm_required 事件） */
  confirmId?: string;
  /** 会话 id */
  sessionId?: string;
  /** 客户端 id */
  clientId?: string;
  /** #1209-4：服务端事件全局序号，执行流据此恢复真实因果关系 */
  seq?: number;
  /** 上下文提示（context_hint 事件） */
  hint?: { label: string; topics: string[]; turnCount: number; keyFactCount: number; recentCount?: number; historyTokens?: number; systemTokens?: number };
  /** 计划 id（task_* 事件） */
  planId?: string;
  /** 步骤序号 */
  stepIndex?: number;
  /** 步骤描述 */
  stepDescription?: string;
  /** 错误文本（error 事件） */
  error?: string;
  /** 安全等级 */
  safety?: string;
  /** 暂停/失败原因 */
  reason?: string;
  /** 摘要文本（task_done 事件：string 兼容旧端，TaskSummary 为结构化总结，§4.1.3） */
  summary?: string | TaskSummary;
  /** 计划步骤列表（task_plan / plan_resplit 事件，权威类型 TaskPlanStep，§4.1.1） */
  steps?: TaskPlanStep[];
  /** #167：规划中的步骤预览项（plan_preview 事件，task_plan 到达后即失效） */
  planPreview?: { index: number; description: string; expectedOutcome?: string }[];
  /** 深度思考事件阶段（thinking 事件）：plan=规划期，step=步骤期，chat=对话期实时推理流（§H2） */
  phase?: 'plan' | 'step' | 'chat';
  /** 心跳时间戳（heartbeat 事件，问题1/§4.1） */
  ts?: number;
  /** 中断 id（interrupt 事件，配合 interrupt_result 回传锚定） */
  interruptId?: string;
  /** 中断种类（confirm 授权 / choice 选项 / input 自由录入） */
  kind?: 'confirm' | 'choice' | 'input' | 'batch';
  /** 批量问卷（F1）：多题向导，仅 kind="batch" 时存在 */
  questions?: Array<{ qid: string; kind: "choice" | "input"; question: string; options?: { id: string; label: string }[]; allowCustom?: boolean; supplement?: boolean; placeholder?: string }>;
  /** 批量题数 */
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
  /** 步骤 id（task_step 事件） */
  stepId?: string;
  /** 状态（步骤/计划/工具） */
  status?: string;
  /** 步骤详情 */
  detail?: string;
  /** 变更的文件路径（file_changed 事件，§6.3/§6.10） */
  path?: string;
  /** 授权渐进信任列表（trust_list 事件，§4.8.2）：已记住并授予的信任工具清单 */
  grants?: TrustGrant[];
  /** 任务是否被用户取消（done 事件，H1/§18.6.1） */
  cancelled?: boolean;
  /** 轮末总结生成中占位（round_summary 事件，#41-问题1）：true 表示服务端已开始生成、
   *  前端应渲染骨架态；随后同 messageId 会再发一条带完整 summary 的实体事件覆盖之。 */
  pending?: boolean;
  /** 操作类型（file_changed 事件）：create/modify/delete */
  operation?: 'create' | 'modify' | 'delete';
  /** 旧内容（file_changed 事件，供 Inline Diff 重建） */
  oldContent?: string;
  /** 新内容（file_changed 事件，供 Inline Diff 重建） */
  newContent?: string;
  /** unified diff 文本（file_changed 事件） */
  diff?: string;
  /** 新增行数（file_changed 事件） */
  additions?: number;
  /** 删除行数（file_changed 事件） */
  deletions?: number;
  /** 计划总步数（task_plan_confirm 事件） */
  stepsCount?: number;
  /** 需用户确认的步骤数（task_plan_confirm 事件） */
  pendingCount?: number;
  /** 需确认步骤清单（task_plan_confirm 事件）：序号 + 标题 + 需确认原因 */
  pendingSteps?: Array<{ index: number; title: string; reason: string }>;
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
    /** #58:上一轮 LLM 调用真实用量（Provider 回传 usage 时才有；无则前端按估算口径兜底） */
    measured?: {
      promptTokens: number;
      completionTokens: number;
      cachedTokens?: number;
    };
    /** #58 自适应阈值:估算/实测校准因子 EMA（factor = 真实 prompt / 估算 prompt，samples 为样本数） */
    calibration?: { factor: number; samples: number };
  };
  /** 重连尝试次数（reconnecting 事件） */
  attempt?: number;
  /** 高危操作影响说明（interrupt 事件，配合红色/琥珀警示） */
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
  /**
   * 是否允许「记住此授权」（interrupt 事件，§4.8.2 信任渐进）。
   * 由 core 按当前权限档位裁决：balanced 档的写操作为 true；
   * 硬底线 / cautious / strict / 强监督为 false。
   */
  allowRemember?: boolean;
  /** 步骤重试次数（task_step 事件，前端展示"重试中"） */
  retryCount?: number;
  /** 通用标签（如意图识别标签，部分事件携带） */
  label?: string;
  /** 子代理任务 id（subagent_status 事件，回传锚点） */
  taskId?: string;
  /** 扩展元数据（context_info 等事件的附加结构） */
  metadata?: unknown;
  // ---- 协议预留事件字段（§5.1.1，后端暂未 emit，前端可先行消费/渲染） ----
  /** 子任务 id（subtask_start / subtask_end） */
  subtaskId?: string;
  /** 父步骤 id（subtask_start 锚定父步骤） */
  parentStepId?: string;
  /** 子任务名称（subtask_start） */
  name?: string;
  /** 嵌套深度（subtask_start，0=根） */
  depth?: number;
  /** 工具参数增量片段（tool_params_delta） */
  delta?: string;
  /** 工具实时标准输出切片（tool_progress） */
  stdout?: string;
  /** 工具实时标准错误切片（tool_progress） */
  stderr?: string;
  /** 工具退出码（tool_progress） */
  exitCode?: number;
  /** 已输出行数（tool_progress） */
  linesEmitted?: number;
  /** 累计输入 token（cost_update） */
  inputTokens?: number;
  /** 累计输出 token（cost_update） */
  outputTokens?: number;
  /** 估算成本（美元，cost_update） */
  estimatedCostUsd?: number;
  /** #58:token 口径标注——measured=全部轮次有真实 usage / mixed=部分 / estimated=全部估算 */
  tokensSource?: "measured" | "mixed" | "estimated";
  /** 停滞秒数（stuck_warning） */
  stuckSeconds?: number;
  /** P0 实时日志流（server_log）：日志级别（info/warn/error/debug） */
  level?: string;
  /** P0 实时日志流（server_log）：ISO 时间戳 */
  timestamp?: string;
  /** 能力 B：Agent 循环轨迹条目（trace 事件）：一条 context / llm_request / llm_response / tool 轨迹，结构与 @moforge/core 的 TraceEntry 一致 */
  entry?: TraceEntry;
  /** 本轮对话序号（round_summary 事件锚定前端逐轮容器） */
  round?: number;
  /** #24 实时注入回执（inject_ack 事件）：是否已被 core 接受（agent 未运行则 false） */
  ok?: boolean;
  /** 关联助手消息 id（round_summary 事件：写入对应轮次汇总卡） */
  messageId?: string;
  /** #47 批量问卷已解决：结构化问答条目（落执行流内联回显） */
  items?: AskResolvedItem[];
  // ── 队列状态（queue_state，§3.1 队列策略/可见性） ──
  /** 当前会话服务端排队中的消息条数（queue_state 事件；正常流程前端预缓冲故多为 0，仅作安全网可见性） */
  queueDepth?: number;
  /** 当前会话生效的服务端队列策略：serial / drop_oldest / priority / reject（queue_state 事件） */
  queuePolicy?: string;
}