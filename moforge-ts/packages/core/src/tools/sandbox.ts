/**
 * Bash 执行安全策略（P3）
 *
 * 命名说明（#166）：本模块是**策略校验层**（正则黑名单 + cwd 收监 + 网络出口白名单），
 * 默认 policy 档下命令仍由 bash-tool 在宿主直接 spawn，**不是 OS 级隔离**。
 * 真正的隔离后端在 sandbox-runner.ts（docker / bubblewrap），默认未启用。
 * 因此面向用户的拒绝文案统一说「安全策略」，不再说「沙箱」，避免让人误以为有沙盒保护。
 *
 * 在 bash-tool 既有「命令黑名单 + 超时 + 输出截断」基础上，补齐三类沙箱约束：
 *  1. cwd jail      —— 命令不得通过 `cd`/`pushd` 把工作目录切到工作区之外（#169 起按工作根解析相对路径与 `~`，
 *     不再只拦绝对写法；越界目录可经授权卡或 MOFORGE_ALLOWED_DIRS（旧 AI_TOOL_ALLOWED_DIRS 兼容）放行。best-effort，Windows 不依赖容器）。
 *  2. 网络出口控制  —— 所有对外网络目标必须命中允许名单（allowlist），否则拒绝执行；
 *                     命中静态 BLOCKED_PATTERNS 的危险命令仍由 bash-tool 原逻辑兜底拦截。
 *  3. 资源上限      —— 超时与最大输出字节数集中可配（默认仍 120s / 50KB），便于策略调整。
 *
 * 设计原则：
 * - 跨平台 best-effort：真正的 CPU/内存 cgroup / job object 在 Windows 上不可移植，
 *   故以「超时 + 输出上限 + 出口白名单 + cwd 收监」作为务实沙箱，静态规则保留作兜底。
 * - 零破坏面：不修改 ToolContext，配置从内置默认值 + 环境变量（MOFORGE_NETWORK_ALLOWLIST，旧 AI_TOOL_NETWORK_ALLOWLIST 兼容）读取，
 *   避免牵动各测试 mock。
 */
import type { SandboxConfig, BashVerdict } from "./sandbox-types";
export type { SandboxConfig, BashVerdict } from "./sandbox-types";

import * as path from "path";

import { WorkspaceAuthorizer } from "../security/workspace-auth";
import { resolveCandidate } from "../security/bash-path-guard";
import { brandEnv } from "../config/env";

/** 沙箱可配置项 */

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
 * 读取沙箱配置：允许通过环境变量 MOFORGE_NETWORK_ALLOWLIST（旧 AI_TOOL_NETWORK_ALLOWLIST 兼容，逗号分隔）覆盖出口白名单。
 */
export function loadSandboxConfig(): SandboxConfig {
  const base: SandboxConfig = { ...DEFAULT_SANDBOX_CONFIG };
  const envList = brandEnv("NETWORK_ALLOWLIST");
  if (envList) {
    const list = envList
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length) base.networkEgressAllowlist = list;
  }
  // 执行沙盒后端（功能 C）：默认 policy（无需 Docker/VM）。可选 docker / os / windows-sandbox / microvm。
  const mode = brandEnv("SANDBOX_MODE");
  if (mode === "docker" || mode === "os" || mode === "windows-sandbox" || mode === "microvm") {
    base.executionMode = mode;
  } else {
    base.executionMode = "policy";
  }
  const img = brandEnv("SANDBOX_IMAGE");
  if (img) base.dockerImage = img;
  return base;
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

/**
 * 对一条 bash 命令做沙箱裁决。
 *
 * - cwd jail：`cd`/`pushd` 目标按工作根解析（含 `..`、`~` 写法），落在工作目录与授权目录之外即拒绝。
 * - 网络出口：提取到的任意主机不在 allowlist → 拒绝。
 * 返回 effectiveCwd 与 maxOutputBytes 供 bash-tool 直接采用。
 */
export function evaluateBashSandbox(
  command: string,
  workspacePath: string,
  config: SandboxConfig = DEFAULT_SANDBOX_CONFIG,
  /** #169：会话 id —— 让 cwd jail 命中 env 静态放行与授权卡批准的目录，避免双重拦截 */
  sessionId?: string,
): BashVerdict {
  const resolvedWs = path.resolve(workspacePath);
  const effectiveCwd = resolvedWs;

  // 1) cwd jail：拦截把工作目录整体切出去的命令。
  //    #169 修复：旧实现只看 path.isAbsolute(target)，`cd ..` / `cd ..\..\x` / `cd ~`
  //    一律放行 —— 一个相对路径就能越界。现统一按工作根解析，越界再交给授权判定。
  if (config.enforceCwdJail) {
    // cmd.exe 的 `cd /d <路径>` 里 /d 是切盘开关而非目标：先归一掉，
    // 否则 `/d` 会被当作路径解析到当前盘根（工作目录之外）而误拦合法命令。
    const cdNormalized = command.replace(/\b(cd|pushd)\s+\/[dD]\s+/gi, "$1 ");
    const cdMatch = cdNormalized.match(/(?:^|[\s;|&])(?:cd|pushd)\s+("[^"]*"|'[^']*'|[^\s;|&]+)/);
    if (cdMatch) {
      const target = cdMatch[1].replace(/^["']|["']$/g, "");
      if (target) {
        // 变量（$DIR）无法静态展开：resolveCandidate 会落回工作根内，按 best-effort 放行
        const resolved = resolveCandidate(target, resolvedWs);
        if (resolved !== resolvedWs && !resolved.startsWith(resolvedWs + path.sep)) {
          const auth = new WorkspaceAuthorizer(resolvedWs, sessionId ?? "");
          if (!auth.isAuthorized(resolved)) {
            return {
              blocked: true,
              blockReason:
                `cwd 越狱被拒绝：命令把工作目录切到 ${resolved}（工作目录之外）。`
                + `确需放行请在弹出的授权卡中确认，或由用户设置 MOFORGE_ALLOWED_DIRS。`,
              effectiveCwd,
              maxOutputBytes: config.maxOutputBytes,
            };
          }
        }
      }
    }
  }

  // 2) 网络出口白名单
  const hosts = extractHosts(command);
  for (const h of hosts) {
    const allowed = config.networkEgressAllowlist.some(
      (a) => h === a || h.endsWith("." + a),
    );
    if (!allowed) {
      return {
        blocked: true,
        blockReason: `网络出口被安全策略拒绝：目标主机 ${h} 不在允许名单内。如确需放行，请将该主机加入 AI_TOOL_NETWORK_ALLOWLIST 环境变量。`,
        effectiveCwd,
        maxOutputBytes: config.maxOutputBytes,
      };
    }
  }

  return { blocked: false, effectiveCwd, maxOutputBytes: config.maxOutputBytes };
}

