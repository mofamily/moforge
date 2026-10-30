/**
 * Chunk 类型。
 *
 * 由 code-style-ts 从 `chunker.ts` 提取（逻辑与类型分离）。
 */

export interface Chunk {
  /** 分块文本内容 */
  content: string;
  /** 起始行（1-based） */
  startLine: number;
  /** 结束行（1-based，含） */
  endLine: number;
}
