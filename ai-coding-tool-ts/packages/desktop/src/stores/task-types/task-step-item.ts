/**
 * TaskStepItem 类型。
 *
 * 由 code-style-ts 从 `task.ts` 提取（逻辑与类型分离）。
 */

export interface TaskStepItem {
  id: string;
  title: string;
  description?: string;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  safety?: "safe" | "risky" | "dangerous";
  complexity?: "simple" | "moderate" | "complex";
  dependencies?: string[];
  detail?: string;
  result?: string;
}