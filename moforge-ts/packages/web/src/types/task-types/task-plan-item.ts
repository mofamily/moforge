/**
 * TaskPlanItem 类型。
 *
 * 由 code-style-ts 从 `task.ts` 提取（逻辑与类型分离）。
 */

export interface TaskPlanItem {
  /** 计划 id */
  planId: string;
  /** 计划状态（字符串透传后端） */
  status: string;
}