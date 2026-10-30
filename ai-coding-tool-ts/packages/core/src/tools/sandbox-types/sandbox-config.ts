/**
 * SandboxConfig 类型。
 *
 * 由 code-style-ts 从 `sandbox.ts` 提取（逻辑与类型分离）。
 */

export interface SandboxConfig {
  /** 允许的网络出口主机（精确匹配 / 后缀为 .host 命中；不做子串匹配，避免 example.com 命中 ample.com） */
  networkEgressAllowlist: string[];
  /** 是否启用 cwd 收监（拦截逃出工作目录的 cd） */
  enforceCwdJail: boolean;
  /** 单条命令最大输出字节数（超出即截断并 kill） */
  maxOutputBytes: number;
  /** 默认超时（秒） */
  timeoutSecDefault: number;
  /** 执行沙盒后端（功能 C）：
   *  policy=宿主直接跑 + sandbox.ts 策略约束（默认，无需 Docker/VM，跨平台含 Windows）
   *  os=Linux bubblewrap 进程级隔离（无需 Docker）
   *  docker=Docker 容器 per-session 强隔离（可选）
   *  windows-sandbox / microvm=更强隔离档（规划设计，待实现） */
  executionMode?: "policy" | "docker" | "os" | "windows-sandbox" | "microvm";
  /** 隔离容器镜像（仅 docker 模式生效） */
  dockerImage?: string;
}
