/**
 * ProjectFile 类型。
 *
 * 由 code-style-ts 从 `project.ts` 提取（逻辑与类型分离）。
 */

export interface ProjectFile {
  /** 完整路径（用于读取内容与定位） */
  path: string;
  /** 展示名（文件名/目录名） */
  name: string;
  /** 节点类型 */
  type: "file" | "directory";
  /** 子节点（仅目录有），用于前端懒加载/展开 */
  children?: ProjectFile[];
  /** 目录当前是否已展开 */
  expanded?: boolean;
  /** 子级是否已从后端拉取（懒加载）：false 表示尚未拉取，展开时需先 /files?path= 请求 */
  loaded?: boolean;
}