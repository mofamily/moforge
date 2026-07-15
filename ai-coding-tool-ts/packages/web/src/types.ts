/**
 * 后端经 WebSocket 下发的事件消息统一结构。
 *
 * `type` 区分事件种类（文本流、工具起止、计划/步骤、确认、错误、连接状态等），
 * 其余字段为各类事件携带的可选载荷。新增事件类型时在此处补充对应字段。
 */
export interface WSMessage {
  /** 事件类型 */
  type:
    | "text" | "tool_start" | "tool_end" | "error" | "done" | "connected"
    | "context_hint"
    | "intent_analyzed" | "plan_created"
    | "confirm_required" | "step_started" | "step_completed" | "step_failed"
    | "execution_completed" | "execution_suggestion"
  | "task_plan" | "task_step" | "task_done" | "task_pause" | "task_plan_confirm" | "file_changed" | "close"
  | "task_simple"
  /** 上下文用量统计（P2-7：token 拆解，配合 context_hint 的轮次/主题） */
  | "context_usage"
  /** 计划动态调整/再拆分（#113：执行中后端发现需重排步骤时下发） */
  | "plan_resplit"
  /** WebSocket 正在尝试自动重连（#113，仅前端内部流转，不持久化） */
  | "reconnecting";
  /** 文本内容（text 事件） */
  content?: string;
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
  /** 上下文提示（context_hint 事件） */
  hint?: { label: string; topics: string[]; turnCount: number; keyFactCount: number };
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
  /** 摘要文本 */
  summary?: string;
  /** 计划步骤列表（task_plan 事件） */
  steps?: { id: string; index?: number; title: string; description?: string; status?: string; safety?: string; complexity?: string; dependencies?: string[] }[];
  /** 步骤 id（task_step 事件） */
  stepId?: string;
  /** 状态（步骤/计划/工具） */
  status?: string;
  /** 步骤详情 */
  detail?: string;
  /** 变更的文件路径（file_changed 事件） */
  filePath?: string;
  /** 计划总步数（task_plan_confirm 事件） */
  stepsCount?: number;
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
  /** 重连尝试次数（reconnecting 事件） */
  attempt?: number;
}

/** 当前正在进行的工具调用（状态栏/进行中工具列表展示用） */
export interface ActiveToolCall {
  /** 工具调用 id */
  id: string;
  /** 工具名称 */
  name: string;
  /** 入参（可选） */
  params?: unknown;
  /** 风险等级 */
  riskLevel: string;
  /** 是否需要用户确认 */
  requiresApproval: boolean;
  /** 执行状态 */
  status: "pending" | "running" | "success" | "error" | "awaiting_approval";
  /** 返回结果（可选） */
  result?: unknown;
}

/** 聊天输入框中的一张待发送图片 */
export interface ChatInputImage {
  /** 图片唯一 id */
  id: string;
  /** 原始文件对象 */
  file: File;
  /** 预览用的 data URL */
  dataUrl: string;
}

/** 发送给多模态模型的消息内容：纯文本，或文本 + 图片 URL 的联合 */
export type VisionContent =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } };

/** 待用户确认的危险/敏感操作信息 */
export interface PendingConfirmation {
  /** 确认请求 id */
  confirmId: string;
  /** 提示信息 */
  message: string;
  /** 关联工具名称（可选） */
  toolName?: string;
  /** 风险等级（可选） */
  riskLevel?: string;
}
