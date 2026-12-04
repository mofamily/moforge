/**
 * 项目/工作区视图类型（从 stores/project.ts 拆出，供 FileChangeList / ChangeRecord 等组件跨文件引用）
 */
import type { FileStatus, FileChangeLite, ProjectFile } from "./project-types";
export type { FileStatus, FileChangeLite, ProjectFile } from "./project-types";

/** 单文件变更状态：修改 / 新增 / 删除 / 重命名 / 未跟踪 */

/** 结构化单文件变更（变更记录 master-detail 的「文件列表」数据；diff 按需懒加载） */

/**
 * 文件树节点：既可能是文件也可能是目录，目录通过 `children` 嵌套子节点。
 */

