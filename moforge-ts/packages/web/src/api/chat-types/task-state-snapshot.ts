/**
 * TaskStateSnapshot 类型。
 *
 * 由 code-style-ts 从 `chat.ts` 提取（逻辑与类型分离）。
 */

export interface TaskStateSnapshot {
  /** 当前计划；若无进行中的计划则为 null */
  plan: {
    /** 计划唯一标识 */
    id: string;
    /** 所属会话 id */
    sessionId: string;
    /** 计划整体状态（字符串透传后端） */
    status: string;
    /** 当前正在执行的步骤下标 */
    currentStepIndex: number;
    /** 步骤总数 */
    stepsCount: number;
    /** 开始时间（ISO 字符串，可选） */
    startedAt?: string;
    /** 完成时间（ISO 字符串，可选） */
    completedAt?: string;
  } | null;
  /** 计划下的全部步骤列表 */
  steps: Array<{
    /** 步骤唯一标识 */
    id: string;
    /** 所属计划 id */
    plan_id: string;
    /** 步骤序号 */
    step_index: number;
    /** 步骤标题 */
    title: string;
    /** 步骤描述 */
    description: string;
    /** 步骤执行状态 */
    status: "pending" | "running" | "completed" | "failed" | "skipped";
    /** 安全等级：安全 / 有风险 / 危险 */
    safety: "safe" | "risky" | "dangerous";
    /** 复杂度：简单 / 适中 / 复杂 */
    complexity: "simple" | "moderate" | "complex";
    /** 依赖关系（JSON 字符串，需解析） */
    dependencies_json: string;
    /** 结果摘要 */
    result_summary: string;
    /** 失败时的错误信息（可选） */
    error_message?: string;
    /** 父步骤 id（用于子任务嵌套，可选） */
    parent_step_id?: string | null;
    /** 嵌套深度（可选） */
    depth?: number;
    /** 关联文件路径（可选） */
    path?: string;
  }>;
  /** 所有工具调用明细 */
  toolCalls: Array<{
    /** 工具调用唯一标识 */
    id: string;
    /** 所属步骤 id */
    step_id: string;
    /** 所属计划 id */
    plan_id: string;
    /** 工具名称（如 read_file、exec 等） */
    tool_name: string;
    /** 请求参数（JSON 字符串，需解析） */
    request_json: string;
    /** 响应结果（JSON 字符串，需解析） */
    response_json: string;
    /** 调用状态（字符串透传后端） */
    status: string;
    /** 耗时（毫秒，可选） */
    duration_ms?: number;
    /** 创建时间（ISO 字符串） */
    created_at: string;
  }>;
  /** §S1/L1：后台 agent 是否有挂起（未解决）的 HITL 中断；直接模式（无 plan）中断也依赖此字段驱动卡片恢复 */
  hasPendingInterrupt?: boolean;
  /** §L7：后台 agent 是否处于主运行循环进行中（thinking/acting，含挂起中断态）；用于「无 plan、无挂起中断的纯运行态」切回时重建 WS 订阅实时刷新 UI */
  isRunning?: boolean;
  /**
   * #247（扫描 P0-7/P1-2）：本次 /task-state 查询是否发生过异常。
   * true 时 isRunning/hasPendingInterrupt/plan 均为不可信降级值，前端看门狗必须跳过本轮判定，
   * 后端也不得据此写回 plan=cancelled。
   */
  queryFailed?: boolean;
  /** 简单任务标记：无 Plan 但已在本会话完成过一次助手回复（H5，§18.6.5） */
  simpleTaskDone?: boolean;
  /** §3.1 队列可见性：当前会话服务端排队中的消息条数（queue_state 同源） */
  queueDepth?: number;
  /** §3.1 队列可见性：当前会话生效的服务端队列策略（serial / drop_oldest / priority / reject） */
  queuePolicy?: string;
  /**
   * #上下文持久化：该会话最近一次「上下文占用快照」（context_usage 事件同源 JSON，落库于 context_usage 表）。
   * 打开会话时由前端回放到 ContextUsageBar；无记录为 null（保持空态）。
   */
  lastContextUsage?: {
    /** 历史对话占用的 token */
    historyTokens: number;
    /** 本次检索召回注入的 token */
    retrievedTokens: number;
    /** 系统提示等固定上下文 token */
    contextTokens: number;
    /** 合计（≈ 单轮 prompt token） */
    totalTokens: number;
    /** 召回的历史轮次数量 */
    retrievedTurns: number;
    /** 召回涉及的话题 */
    topics: string[];
    /** 上一轮 LLM 调用真实用量（Provider 回传 usage 时才有） */
    measured?: { promptTokens: number; completionTokens: number; cachedTokens?: number };
    /** 估算/实测校准因子 EMA */
    calibration?: { factor: number; samples: number };
    /** #104 续：true = 旧会话无落库快照时的「字符÷4」粗估兜底（非实测/非落库口径） */
    estimated?: boolean;
  } | null;
}