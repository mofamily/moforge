/**
 * DiffHunk 类型。
 *
 * 由 code-style-ts 从 `diff.ts` 提取（逻辑与类型分离）。
 */
import type { DiffLine } from "./diff-line";

export interface DiffHunk {
  /** 旧文件起始行（1-based） */
  oldStart: number;
  /** 新文件起始行（1-based） */
  newStart: number;
  /** 该 hunk 内的变更行 */
  lines: DiffLine[];
}
