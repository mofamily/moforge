/**
 * Task step record。
 *
 * 导出符号：TaskStepRecord。
 */
import type { ToolCallRecord } from "./tool-call-record";

/**
 * 计划步骤执行记录（落库用）。
 */
export interface TaskStepRecord {
  id: string;
  title: string;
  description: string;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  safety: "safe" | "risky" | "dangerous";
  complexity: "simple" | "moderate" | "complex";
  dependencies: string[];
  toolCalls: ToolCallRecord[];
  resultSummary: string;
  errorMessage?: string;
  startedAt?: string;
  completedAt?: string;
}
