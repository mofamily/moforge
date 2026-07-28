/**
 * 任务规划与执行层类型（ExecutionConfig / TaskIntent / TaskStep / TaskPlan / ExecutionResult）
 */

export interface ExecutionConfig {
  mode: "direct" | "plan"; // direct=直接执行；plan=先出计划并逐步确认（见 AutoConfirmGate）
  autoConfirm: {
    safeOperations: boolean; // 安全操作是否免确认自动执行
    destructiveOperations: boolean; // 是否放行「危险操作」免确认（硬底线，谨慎开启）
    complexityThreshold: number; // 复杂度超过此阈值（见 getComplexityValue）即需人工确认
  };
  interrupt: {
    enabled: boolean; // 是否启用中断确认通道（人机协同 HITL，见 interrupt 事件）
    atAnyStep: boolean; // 是否允许在任意（不仅危险）步骤插入中断点
  };
  evaluate: {
    autoSuggest: boolean; // 目标未达成时是否允许 Evaluator 自动续做建议
    maxIterations: number; // 自动续做的最大迭代次数上限
  };
}

export interface TaskIntent {
  goal: string;
  scope: {
    files: string[];
    operations: string[];
    riskLevel: "low" | "medium" | "high";
  };
  /** 复杂度分级（simple=单步可直接；moderate=几步；complex=多步需规划） */
  complexity?: "simple" | "moderate" | "complex";
  /** 是否需要先拆成多步计划再执行（简单任务为 false，直接执行不建 plan） */
  requiresPlan?: boolean;
  constraints: string[];
  missingInfo: string[];
}

export interface TaskStep {
  id: string;
  index: number;
  description: string;
  safety: { level: "safe" | "caution" | "danger"; reason?: string };
  complexity: number;
  dependencies: number[];
  status: "pending" | "in_progress" | "completed" | "failed" | "skipped" | "paused";
  requiresConfirm: boolean;
  /** 上级步骤 ID（NULL=一级 Step）；支持任意深度嵌套 */
  parentStepId?: string;
  /** 层级深度：0=一级, 1=二级（子步骤）… */
  depth?: number;
  /** 编号路径：'1' / '1.1' / '1.1.1'，便于 UI 缩进与回放 */
  path?: string;
  /** 运行期组装的嵌套子步骤（不持久化，由读取侧按 parentStepId 组装） */
  children?: TaskStep[];
}

export interface TaskPlan {
  id: string;
  steps: TaskStep[];
  totalComplexity: number;
  estimatedDuration: string;
  /** 规划推理（G1 深度思考）：Provider 吐出的 reasoning_content 或轻量调用产出，供 thinking(plan) 事件与 user_profile 嵌入 */
  reasoning?: string;
}

export interface ExecutionResult {
  planId: string;
  steps: TaskStep[];
  summary: { succeeded: number; failed: number; skipped: number; totalTime: number };
  goalAchieved: boolean;
  suggestion?: string;
}
