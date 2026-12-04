/**
 * MCP 子进程启动选项（#176）。
 *
 * 动机：旧实现 `spawn(cmd, args, { env: { ...process.env } })` 且不传 cwd ——
 * MCP server 由项目规则文件（.moforgerc 优先，兼容 .aitoolrc / .cursorrules）声明即可被自动拉起，
 * 并继承宿主全部环境变量（含可能的凭据），等于一条不受任何围栏约束的任意代码执行通道。
 */
export interface McpSpawnOptions {
  /** 子进程工作目录：锚定到会话工作目录（或配置里显式声明的 cwd），不再继承 server 进程 cwd */
  cwd?: string;
  /** 额外注入的环境变量（来自配置，优先级高于宿主白名单同名项） */
  env?: Record<string, string>;
}
