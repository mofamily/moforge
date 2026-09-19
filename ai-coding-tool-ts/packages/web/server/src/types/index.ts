/** 聊天请求：标识会话与用户消息。 */
export interface ChatRequest {
  /** 会话 ID */
  sessionId: string;
  /** 用户消息文本 */
  message: string;
}

/** 聊天响应：服务端对一条消息的回执。 */
export interface ChatResponse {
  /** 会话 ID */
  sessionId: string;
  /** 消息 ID */
  messageId: string;
  /** 回复内容 */
  content: string;
}

/** 会话（工作区）元信息。 */
export interface SessionInfo {
  /** 会话唯一 ID */
  id: string;
  /** 会话显示名 */
  name: string;
  /** 使用的模型 */
  model: string;
  /** 绑定的项目目录路径（层1：agent 绑定层） */
  projectPath: string;
  /** 任务隔离子目录（层2：运行时隔离），空串=旧会话回退 projectPath */
  workspaceDir?: string;
  /** 绑定的目录级 agent ID（B 预留） */
  agentId?: string;
  /** agent 类型（B 预留，默认 default） */
  agentType?: "default" | "worker" | "planner";
  /** 消息条数 */
  messageCount: number;
  /** 创建时间（ISO 字符串） */
  createdAt: string;
  /** 更新时间（ISO 字符串） */
  updatedAt: string;
}

/** 项目（工作区）信息。 */
export interface ProjectInfo {
  /** 工作区根路径 */
  rootPath: string;
  /** 工作区名称 */
  name: string;
  /** 工作区类型 */
  type: string;
}

/** 单个 LLM Provider 的配置。 */
export interface ProviderConfig {
  /** Provider 标识（如 deepseek / qwen） */
  id: string;
  /** 显示名 */
  name: string;
  /** API 基地址 */
  baseURL: string;
  /** API Key（敏感，持久化时需注意） */
  apiKey: string;
  /** 模型名 */
  model: string;
  /** 补充说明（可选） */
  description?: string;
}

/** 全局应用配置（对应 config.json）。 */
export interface AppConfig {
  /** 可用 Provider 列表 */
  providers: ProviderConfig[];
  /** 当前激活的 Provider id */
  activeProvider: string;
  /** Agent 最大轮次 */
  maxTurns: number;
  /** 工具执行超时（秒） */
  toolTimeout: number;
  /** 界面字体大小 */
  fontSize: number;
  /** 主题 */
  theme: "dark" | "light";
}

/**
 * Agent 通过 WebSocket 下发的事件消息（与 AgentService 的 agentEvent 一一对应）。
 * type 决定其余字段的含义，多数字段按事件类型可选。
 */
// 单一权威「计划步骤」类型来自 core（根治 steps 路径 as any，§4.1.1）
import type { TaskPlanStep, TaskSummary, TraceEntry } from "@ai-tool/core";

export interface WSMessage {
  /** 事件类型：文本、工具起止、错误、确认请求、任务计划/步骤/完成/暂停、上下文提示、文件变更等 */
  type: "text" | "tool_start" | "tool_end" | "error" | "done" | "confirm_required" | "context_hint"
    | "task_plan" | "task_step" | "task_done" | "task_pause" | "file_changed" | "close"
    /** 上下文用量统计（P2-7：token 拆解） */
    | "context_usage"
    /** 计划动态调整/再拆分（#113） */
    | "plan_resplit"
    /** 深度思考/规划推理事件（G1，§4.3.5） */
    | "thinking"
    /** 统一中断-恢复（HITL，决策①）：confirm/choice/input 共用（§4.6） */
    | "interrupt"
    /** 简单任务（有动作 + 不建 plan）执行完成标记，前端展示「简单任务·已完成」 */
    | "task_simple"
    /** 进度占位（问题1/§4.1）：规划等无 text 阶段下发，避免对话区长时间空白 */
    | "progress"
    /** 心跳保活（问题1/§4.1）：长 LLM 调用期间每 5s 一次，前端据此更新「思考线」 */
    | "heartbeat"
    /** 子任务起止（§4.9 并行/嵌套子任务泳道） */
    | "subtask_start" | "subtask_end"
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
    | "round_summary";
  /** 文本/错误信息内容 */
  content?: string;
  /** 简短标签（如 task_simple 事件的「简单任务已完成」） */
  label?: string;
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
  /** 上下文召回提示（已引用轮次/主题） */
  hint?: { label: string; topics: string[]; turnCount: number; keyFactCount: number };
  /** 任务计划 ID */
  planId?: string;
  /** 任务步骤列表（权威类型 TaskPlanStep，§4.1.1） */
  steps?: TaskPlanStep[];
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
  /** 中断种类（confirm 授权 / choice 选项 / input 自由录入） */
  kind?: 'confirm' | 'choice' | 'input';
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
  /** 是否允许「记住此授权」（§4.8.2 信任渐进，由 core 按权限档位裁决） */
  allowRemember?: boolean;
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
}
