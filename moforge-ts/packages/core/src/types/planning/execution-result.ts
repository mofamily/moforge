/**
 * 执行结果：计划执行后的步骤状态、汇总与是否达成目标。
 */
import type { TaskStep } from "./task-step";
export interface ExecutionResult {
  planId: string;
  steps: TaskStep[];
  summary: { succeeded: number; failed: number; skipped: number; totalTime: number };
  goalAchieved: boolean;
  suggestion?: string;
}
