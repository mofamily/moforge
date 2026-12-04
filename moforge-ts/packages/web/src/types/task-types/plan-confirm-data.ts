/**
 * PlanConfirmData 类型。
 *
 * 由 code-style-ts 从 `task.ts` 提取（逻辑与类型分离）。
 */

export interface PlanConfirmData {
  /** 总步骤数 */
  stepsCount: number;
  /** 待确认步骤数 */
  pendingCount: number;
  /** 待确认步骤列表（含原因） */
  pendingSteps: Array<{ index: number; title: string; reason: string }>;
}