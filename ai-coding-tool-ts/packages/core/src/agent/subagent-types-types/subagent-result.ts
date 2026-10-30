/**
 * SubagentResult 类型。
 *
 * 由 code-style-ts 从 `subagent-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface SubagentResult {
  taskId: string;
  /** 是否成功（失败须如实上报，主代理不可伪造成功） */
  success: boolean;
  /** 压缩后的结构化摘要：做了什么 / 产出物路径 / 关键错误 */
  summary: string;
  /** 产出物路径清单（文件类子任务） */
  artifacts?: string[];
  /** 失败时的错误原文 */
  error?: string;
}
