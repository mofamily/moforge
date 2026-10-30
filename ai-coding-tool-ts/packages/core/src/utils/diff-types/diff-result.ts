/**
 * DiffResult 类型。
 *
 * 由 code-style-ts 从 `diff.ts` 提取（逻辑与类型分离）。
 */
import type { DiffHunk } from "./diff-hunk";

export interface DiffResult {
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  /** 是否无差异 */
  empty: boolean;
}
