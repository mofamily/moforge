/**
 * TaskPlanItem 类型。
 *
 * 由 code-style-ts 从 `task.ts` 提取（逻辑与类型分离）。
 */

export interface TaskPlanItem {
  planId: string;
  status: string;
}