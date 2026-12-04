/**
 * CreateTaskOptions 类型。
 *
 * 由 code-style-ts 从 `useTaskCreation.ts` 提取（逻辑与类型分离）。
 */

export interface CreateTaskOptions {
  /** 任务 / 会话名称 */
  name: string;
  /** 任务备注（可选） */
  description?: string;
  /** 绑定的工作目录（可选，留空则用当前目录） */
  projectPath?: string;
}