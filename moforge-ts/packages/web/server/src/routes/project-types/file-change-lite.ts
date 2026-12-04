/**
 * FileChangeLite 类型。
 *
 * 由 code-style-ts 从 `project.ts` 提取（逻辑与类型分离）。
 */
import type { FileStatus } from "./file-status";

export interface FileChangeLite {
  path: string;
  status: FileStatus;
  additions: number;
  deletions: number;
}