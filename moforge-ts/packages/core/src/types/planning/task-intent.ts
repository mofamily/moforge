/**
 * 任务意图：LLM 对用户输入的结构化理解（目标 / 范围 / 复杂度 / 约束）。
 */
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
