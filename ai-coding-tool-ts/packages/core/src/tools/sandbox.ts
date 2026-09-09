/**
 * Bash 执行沙箱策略（P3）
 *
 * 在 bash-tool 既有「命令黑名单 + 超时 + 输出截断」基础上，补齐三类沙箱约束：
 *  1. cwd jail      —— 命令不得通过 `cd` 切到工作目录之外的绝对路径（best-effort，Windows 不依赖容器）。
 *  2. 网络出口控制  —— 所有对外网络目标必须命中允许名单（allowlist），否则拒绝执行；
 *                     命中静态 BLOCKED_PATTERNS 的危险命令仍由 bash-tool 原逻辑兜底拦截。
 *  3. 资源上限      —— 超时与最大输出字节数集中可配（默认仍 120s / 50KB），便于策略调整。
 *
 * 设计原则：
 * - 跨平台 best-effort：真正的 CPU/内存 cgroup / job object 在 Windows 上不可移植，
 *   故以「超时 + 输出上限 + 出口白名单 + cwd 收监」作为务实沙箱，静态规则保留作兜底。
 * - 零破坏面：不修改 ToolContext，配置从内置默认值 + 环境变量（AI_TOOL_NETWORK_ALLOWLIST）读取，
 *   避免牵动各测试 mock。
 */

import * as path from "path";

/** 沙箱可配置项 */
export interface SandboxConfig {
  /** 允许的网络出口主机（子串匹配：相等 / 后缀为 .host / 包含 host 均视为命中） */
  networkEgressAllowlist: string[];
  /** 是否启用 cwd 收监（拦截逃出工作目录的 cd） */
  enforceCwdJail: boolean;
  /** 单条命令最大输出字节数（超出即截断并 kill） */
  maxOutputBytes: number;
  /** 默认超时（秒） */
  timeoutSecDefault: number;
}

/** 默认沙箱配置：覆盖常见研发出口主机，其余一律拦截 */
export const DEFAULT_SANDBOX_CONFIG: SandboxConfig = {
  networkEgressAllowlist: [
    "localhost",
    "127.0.0.1",
    "::1",
    "registry.npmjs.org",
    "registry.npmmirror.com",
    "registry.yarnpkg.com",
    "github.com",
    "gitlab.com",
    "gitee.com",
    "api.deepseek.com",
    "dashscope.aliyuncs.com",
    "open.bigmodel.cn",
    "pypi.org",
    "files.pythonhosted.org",
    "proxy.golang.org",
    "storage.googleapis.com",
    "objects.githubusercontent.com",
    "codeload.github.com",
    "update.code.visualstudio.com",
  ],
  enforceCwdJail: true,
  maxOutputBytes: 50000,
  timeoutSecDefault: 120,
};

/**
 * 读取沙箱配置：允许通过环境变量 AI_TOOL_NETWORK_ALLOWLIST（逗号分隔）覆盖出口白名单。
 */
export function loadSandboxConfig(): SandboxConfig {
  const envList = process.env.AI_TOOL_NETWORK_ALLOWLIST;
  if (envList) {
    const list = envList
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length) {
      return { ...DEFAULT_SANDBOX_CONFIG, networkEgressAllowlist: list };
    }
  }
  return DEFAULT_SANDBOX_CONFIG;
}

/**
 * 从命令中提取可能的网络出口主机。
 * 覆盖：http(s)://host、git@host:/ssh user@host、scp/rsync host、管道 `| sh` 的 http(s) URL。
 */
export function extractHosts(command: string): string[] {
  const hosts = new Set<string>();
  const urlRe = /https?:\/\/([^\/\s'"]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(command))) hosts.add(m[1]);

  // git@host:path / ssh user@host / scp host:path / rsync host::
  const atRe = /(?:git|ssh|scp|rsync)\s+(?:-[\w]+\s+)*((?:[\w.-]+@)?([\w.-]+))(?::|\s|$)/gi;
  while ((m = atRe.exec(command))) {
    const cand = m[2] || m[1];
    if (cand && cand.includes(".")) hosts.add(cand);
  }
  return [...hosts];
}

/** 沙箱裁决结果 */
export interface BashVerdict {
  /** 是否被沙箱拒绝（拒绝时不执行命令，直接返回失败结果） */
  blocked: boolean;
  /** 拒绝原因（blocked 时填充） */
  blockReason?: string;
  /** 实际生效的工作目录（收监后恒为工作目录根） */
  effectiveCwd: string;
  /** 生效的最大输出字节数 */
  maxOutputBytes: number;
}

/**
 * 对一条 bash 命令做沙箱裁决。
 *
 * - cwd jail：命中绝对路径 `cd` 且解析后不在工作目录内 → 拒绝。
 * - 网络出口：提取到的任意主机不在 allowlist → 拒绝。
 * 返回 effectiveCwd 与 maxOutputBytes 供 bash-tool 直接采用。
 */
export function evaluateBashSandbox(
  command: string,
  workspacePath: string,
  config: SandboxConfig = DEFAULT_SANDBOX_CONFIG,
): BashVerdict {
  const resolvedWs = path.resolve(workspacePath);
  const effectiveCwd = resolvedWs;

  // 1) cwd jail：拦截逃出工作目录的 cd
  if (config.enforceCwdJail) {
    const cdMatch = command.match(/(^|[\s;|&])cd\s+(\S+)/);
    if (cdMatch) {
      const target = cdMatch[2];
      if (path.isAbsolute(target)) {
        const resolved = path.resolve(target);
        if (resolved !== resolvedWs && !resolved.startsWith(resolvedWs + path.sep)) {
          return {
            blocked: true,
            blockReason: `cwd 越狱被拒绝：命令试图切换到工作目录之外的绝对路径 ${target}`,
            effectiveCwd,
            maxOutputBytes: config.maxOutputBytes,
          };
        }
      }
    }
  }

  // 2) 网络出口白名单
  const hosts = extractHosts(command);
  for (const h of hosts) {
    const allowed = config.networkEgressAllowlist.some(
      (a) => h === a || h.endsWith("." + a) || h.includes(a),
    );
    if (!allowed) {
      return {
        blocked: true,
        blockReason: `网络出口被沙箱拒绝：目标主机 ${h} 不在允许名单内。如确需放行，请将该主机加入 AI_TOOL_NETWORK_ALLOWLIST 环境变量。`,
        effectiveCwd,
        maxOutputBytes: config.maxOutputBytes,
      };
    }
  }

  return { blocked: false, effectiveCwd, maxOutputBytes: config.maxOutputBytes };
}
