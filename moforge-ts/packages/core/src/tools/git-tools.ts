/**
 * Git 工具集
 *
 * 提供常用的 Git 操作能力：
 * - git_status:   查看仓库当前状态
 * - git_diff:     查看工作区/暂存区的更改
 * - git_log:      查看提交历史
 * - git_commit:   创建提交（危险操作，需用户确认）
 *
 * 所有命令都在 workspacePath（项目根目录）下执行，
 * 通过 execSync 同步调用 git CLI，超时 30 秒。
 */

import { execFileSync } from "child_process";
import type { Tool } from "../types";

/**
 * 在指定工作目录下执行 git 命令。
 *
 * 统一封装 git CLI 调用，失败时返回可读的错误信息而非抛出异常，
 * 便于上层工具把错误回传给 LLM。
 *
 * @param args - git 子命令及参数数组（如 ['status', '--short']）
 * @param workspacePath - 命令执行的工作目录（项目根目录）
 * @returns 命令的标准输出（去除首尾空白），失败返回错误描述
 */
function runGit(args: string[], workspacePath: string): string {
  try {
    // #173：execFileSync + 参数数组，不经 shell。旧实现把 args join 成一条字符串交给 shell，
    // 于是 commit message / 文件名里的 `;`、`$(...)`、反引号会被当作命令执行（模型可控输入）。
    const result = execFileSync("git", args, {
      cwd: workspacePath,
      encoding: "utf-8",
      timeout: 30000,
      maxBuffer: 1024 * 1024,
    });
    return result.trim() || "(no output)";
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : String(error);
    return `Git 命令失败: ${errMsg}`;
  }
}

/**
 * git_status - 查看 Git 仓库当前状态（safe）。
 *
 * 使用 `git status --short` 输出简洁状态，适合 Agent 快速判断有哪些改动。
 */
export const gitStatusTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "git_status",
      description: "查看 Git 仓库的当前状态（修改、暂存、未跟踪文件等）",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,
  handler: async (_params, context) => ({
    success: true,
    output: runGit(["status", "--short"], context.workspacePath),
  }),
};

/**
 * git_diff - 查看 Git 仓库的更改（safe）。
 *
 * 默认查看未暂存的更改；支持只查看已暂存（`--staged`）或指定文件。
 * 输出超过 5000 字符时截断，避免超长 diff 撑爆上下文。
 */
export const gitDiffTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "git_diff",
      description: "查看 Git 仓库中未暂存的更改（unified diff 格式）",
      parameters: {
        type: "object",
        properties: {
          staged: {
            type: "boolean",
            description: "是否只查看已暂存的更改（git diff --staged）",
          },
          file: {
            type: "string",
            description: "只查看指定文件的更改（可选）",
          },
        },
        required: [],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,
  handler: async (params, context) => {
    const args = ["diff"];
    if (params.staged) args.push("--staged");
    if (params.file) args.push("--", params.file as string);
    const output = runGit(args, context.workspacePath);
    return {
      success: true,
      output: output.length > 5000 ? output.substring(0, 5000) + "\n...(truncated)" : output,
    };
  },
};

/**
 * git_log - 查看 Git 提交历史（safe）。
 *
 * 输出按 `--oneline --decorate` 精简展示；count 上限 50 防止输出过长。
 */
export const gitLogTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "git_log",
      description: "查看 Git 提交历史记录",
      parameters: {
        type: "object",
        properties: {
          count: {
            type: "number",
            description: "显示的提交数量（默认 10）",
          },
          file: {
            type: "string",
            description: "只查看指定文件的提交历史（可选）",
          },
        },
        required: [],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,
  handler: async (params, context) => {
    const count = (params.count as number) || 10;
    const args = ["log", `-${Math.min(count, 50)}`, "--oneline", "--decorate"];
    if (params.file) args.push("--", params.file as string);
    const output = runGit(args, context.workspacePath);
    return { success: true, output };
  },
};

/**
 * git_commit - 创建 Git 提交（dangerous，需用户确认）。
 *
 * 提交前会先 `git add` 暂存目标文件（不传 files 则 `git add -A` 暂存全部）。
 * 提交信息作为独立 argv 传给 git（#173 起不经 shell），无需也不应再做引号转义。
 */
export const gitCommitTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "git_commit",
      description: "创建 Git 提交。提交前会先执行 git add 暂存变更文件。",
      parameters: {
        type: "object",
        properties: {
          message: {
            type: "string",
            description: "提交信息（commit message）",
          },
          files: {
            type: "array",
            items: { type: "string" },
            description: "要提交的文件列表（可选，不传则提交所有已变更文件）",
          },
        },
        required: ["message"],
      },
    },
  },
  riskLevel: "dangerous",
  requiresApproval: true,
  handler: async (params, context) => {
    const message = params.message as string;
    if (!message || message.trim().length === 0) {
      return { success: false, output: "", error: "提交信息不能为空" };
    }
    const files = params.files as string[] | undefined;
    if (files && files.length > 0) {
      // 用 '--' 隔开文件名参数，避免文件名形如 '-foo' 被 git 当作选项解析（即「文件名即参数注入」防护）
      const addResult = runGit(["add", "--", ...files], context.workspacePath);
      if (addResult.startsWith("Git 命令失败")) {
        return { success: false, output: "", error: addResult };
      }
    } else {
      const addResult = runGit(["add", "-A"], context.workspacePath);
      if (addResult.startsWith("Git 命令失败")) {
        return { success: false, output: "", error: addResult };
      }
    }
    // #173：不再手工加引号转义——参数直接进 execFileSync 的 argv，引号会被当字面量写进提交信息
    const output = runGit(["commit", "-m", message], context.workspacePath);
    const success = !output.startsWith("Git 命令失败");
    return { success, output, error: success ? undefined : output };
  },
};

/**
 * 创建所有 Git 基础工具。
 *
 * @returns Git 工具数组（status / diff / log / commit）
 */
export function createGitTools(): Tool[] {
  return [gitStatusTool, gitDiffTool, gitLogTool, gitCommitTool];
}
