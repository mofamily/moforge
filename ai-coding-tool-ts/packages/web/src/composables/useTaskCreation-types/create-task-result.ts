/**
 * CreateTaskResult 类型。
 *
 * 由 code-style-ts 从 `useTaskCreation.ts` 提取（逻辑与类型分离）。
 */

export interface CreateTaskResult {
  /** 新建任务 id */
  taskId: string;
  /** 新建会话 id */
  sessionId: string;
}