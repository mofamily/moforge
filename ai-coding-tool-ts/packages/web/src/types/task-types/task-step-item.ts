/**
 * TaskStepItem 类型。
 *
 * 由 code-style-ts 从 `task.ts` 提取（逻辑与类型分离）。
 */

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