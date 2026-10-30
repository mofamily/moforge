/**
 * UserProfileResult 类型。
 *
 * 由 code-style-ts 从 `rag-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface UserProfileResult {
  summary: string;
  score: number;
  kind: string;
}

/** 任务步骤索引条目（§4.7.2 ①，双写 + 过往任务召回） */
