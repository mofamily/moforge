/**
 * ChunkOptions 类型。
 *
 * 由 code-style-ts 从 `chunker.ts` 提取（逻辑与类型分离）。
 */

export interface ChunkOptions {
  /** 每块最大行数，默认 1000 */
  chunkSize?: number;
  /** 块间重叠行数，默认 100 */
  chunkOverlap?: number;
}
