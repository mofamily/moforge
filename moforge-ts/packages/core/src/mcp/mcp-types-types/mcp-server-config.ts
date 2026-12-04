/**
 * McpServerConfig 类型。
 *
 * 由 code-style-ts 从 `mcp-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface McpServerConfig {

  /** 命令 (如 'npx -y @modelcontextprotocol/server-filesystem /workspace') */

  command: string;

  /** 启动参数 */

  args?: string[];

  /** 环境变量 */

  env?: Record<string, string>;

  /**
   * #176：配置来源。
   *
   * project = 工作区规则文件（.moforgerc 优先，兼容 .aitoolrc / .cursorrules）声明（克隆仓库即带来，默认**不自动连接**）；
   * global  = 用户主目录 config.json 声明（用户自己的选择，默认信任）。
   */

  source?: "project" | "global";

  /** #176：子进程工作目录；缺省用会话工作目录（而非继承 server 进程 cwd） */

  cwd?: string;

}
