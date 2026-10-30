/**
 * ProjectInfo 类型。
 *
 * 由 code-style-ts 从 `types/index.ts` 拆分（每 interface 一文件）。
 */

export interface ProjectInfo {
  /** 工作区根路径 */
  rootPath: string;
  /** 工作区名称 */
  name: string;
  /** 工作区类型 */
  type: string;
}