/**
 * 项目探测信息：类型 / 名称 / 根路径 / 配置文件 / 结构摘要。
 */
export interface ProjectInfo {
  type: "node" | "java" | "python" | "go" | "rust" | "unknown";
  name: string;
  rootPath: string;
  configFiles: string[];
  structSummary: string;
}
