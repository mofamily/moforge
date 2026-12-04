/**
 * Execution plan。
 *
 * 导出符号：ExecutionPlan。
 */
import type { PlanStep } from "./plan-step";

/**
 * 执行计划（计划模式入口）：一组有序步骤 + 可选复杂度/时长估算。
 */
export interface ExecutionPlan {
  id: string;
  steps: PlanStep[];
  totalComplexity?: number;
  estimatedDuration?: string;
}
