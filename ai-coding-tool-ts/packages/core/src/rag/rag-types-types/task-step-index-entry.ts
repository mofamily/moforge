/**
 * TaskStepIndexEntry 类型。
 *
 * 由 code-style-ts 从 `rag-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface TaskStepIndexEntry {
  planId: string;
  stepId: string;
  sessionId?: string;
  title: string;
  description: string;
  expectedOutcome?: string;
  status?: string;
}

/** 任务步骤检索结果 */
