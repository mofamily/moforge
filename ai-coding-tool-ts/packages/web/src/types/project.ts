/**
 * 项目/工作区视图类型（从 stores/project.ts 拆出，供 FileChangeList / ChangeRecord 等组件跨文件引用）
 */

/** 单文件变更状态：修改 / 新增 / 删除 / 重命名 / 未跟踪 */
export type FileStatus = "M" | "A" | "D" | "R" | "??";

/** 结构化单文件变更（变更记录 master-detail 的「文件列表」数据；diff 按需懒加载） */
export interface FileChangeLite {
  path: string;
  status: FileStatus;
  additions: number;
  deletions: number;
}

/**
 * 文件树节点：既可能是文件也可能是目录，目录通过 `children` 嵌套子节点。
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
