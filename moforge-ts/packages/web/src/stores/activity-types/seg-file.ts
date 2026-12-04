/**
 * SegFile 类型。
 *
 * 由 code-style-ts 从 `activity.ts` 提取（逻辑与类型分离）。
 */

export interface SegFile {
  kind: "file";
  path: string;
  operation: string;
  additions?: number;
  deletions?: number;
  diff?: string;
  oldContent?: string;
  newContent?: string;
}