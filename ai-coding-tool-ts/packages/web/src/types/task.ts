/**
 * 任务面板视图类型（从 stores/task.ts 拆出，供 InlineStepView / InterruptCard 等组件跨文件引用）
 */

/** 单个任务步骤的展示模型（由后端 TaskStateSnapshot 转换而来） */
export interface TaskStepItem {
  /** 步骤唯一标识 */
  id: string;
  /** 步骤标题 */
  title: string;
  /** 步骤描述（可选） */
  description?: string;
  /** 执行状态 */
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  /** 安全等级（可选） */
  safety?: "safe" | "risky" | "dangerous";
  /** 复杂度（可选） */
  complexity?: "simple" | "moderate" | "complex";
  /** 依赖的步骤 id 列表 */
  dependencies?: string[];
  /** 执行详情 */
  detail?: string;
  /** 执行结果 */
  result?: string;
  /** 重试次数 */
  retryCount?: number;
  /** 父步骤 id（用于子任务） */
  parentStepId?: string;
  /** 嵌套深度 */
  depth?: number;
  /** 关联文件路径（可选） */
  path?: string;
}

/** 当前计划的轻量摘要 */
export interface TaskPlanItem {
  /** 计划 id */
  planId: string;
  /** 计划状态（字符串透传后端） */
  status: string;
}

/** 计划确认弹窗所需的数据 */
export interface PlanConfirmData {
  /** 总步骤数 */
  stepsCount: number;
  /** 待确认步骤数 */
  pendingCount: number;
  /** 待确认步骤列表（含原因） */
  pendingSteps: Array<{ index: number; title: string; reason: string }>;
}

/** 当前待处理的中断（HITL，§4.6）：前端据此在对应步骤节点渲染 InterruptCard */
export interface InterruptView {
  /** 中断 id（回传锚点） */
  interruptId: string;
  /** 锚定的步骤 id（V3 树节点渲染） */
  stepId?: string;
  /** 计划 id */
  planId?: string;
  /** 中断种类（confirm 授权 / choice 选项 / input 自由录入） */
  kind: "confirm" | "choice" | "input";
  /** 标题/提问 */
  title: string;
  /** 补充说明 */
  message?: string;
  /** 选项列表（choice 事件） */
  options?: { id: string; label: string }[];
  /** 选项不足时允许自由录入（场景 C） */
  allowCustom?: boolean;
  /** 密码/密钥输入（前端掩码，不回显明文） */
  mask?: boolean;
  /** 输入框占位提示 */
  placeholder?: string;
  /** 高危影响说明（confirm 事件，§4.8） */
  impact?: string;
  /** 风险等级（confirm 事件） */
  riskLevel?: "safe" | "risky" | "dangerous";
  /**
   * 是否允许勾选「记住此授权」（§4.8.2 信任渐进），由 core 按当前权限档位裁决下发。
   * 缺省（旧后端未下发）时按 riskLevel 兜底：非 dangerous 即允许，保持向后兼容。
   */
  allowRemember?: boolean;
}
