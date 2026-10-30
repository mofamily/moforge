/**
 * FindReferencesResult 类型。
 *
 * 由 code-style-ts 从 `ast-parser.ts` 提取（逻辑与类型分离）。
 */

export interface FindReferencesResult {
  /** 被引用的符号名 */
  symbol: string;
  /** 引用位置列表（行/列/上下文片段） */
  references: Array<{ line: number; column: number; context: string }>;
}
