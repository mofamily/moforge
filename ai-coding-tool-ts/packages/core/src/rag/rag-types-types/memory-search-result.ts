/**
 * MemorySearchResult 类型。
 *
 * 由 code-style-ts 从 `rag-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface MemorySearchResult {
  summary: string;
  score: number;
  turnId: number;
  role: string;
  timestamp: number;
}

/** 跨会话用户画像条目（§4.7.2 ②，越用越理解用户） */
