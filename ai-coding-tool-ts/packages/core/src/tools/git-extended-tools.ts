/**
 * Git 扩展工具集
 *
 * 在基础 Git 工具之上提供更高级的协作能力：
 * - git_branch:   分支管理（list/create/switch/create_and_switch）
 * - git_push:     推送到远程，并可尝试创建 MR/PR（危险操作，需用户确认）
 */

import { execFileSync } from "child_process";
import type { Tool } from "../types";

/**
 * 在指定目录下执行 git 命令，返回 stdout/stderr。
 *
 * 与 git-tools 的 runGit 不同，这里同时返回 stderr，
 * 便于上层根据 `fatal`/`error` 关键字判断推送等命令是否真正成功。
 *
 * @param cwd - 命令执行目录（项目根目录）
 * @param args - git 参数数组（如 ['push','-u','origin','main']）
 * @returns 标准输出与标准错误（失败时也包含错误信息，不抛异常）
 */
function runGit(cwd: string, args: string[]): { stdout: string; stderr: string } {
  try {
    // #173：execFileSync + argv 数组。旧实现 execSync(`git ${args}`) 走 shell，
    // 而 args 里拼的是模型可控的分支名 / remote / commit 标题，
    // `x; calc.exe` 或 `$(...)` 这类输入即可在宿主执行任意命令。
    const r = execFileSync("git", args, { cwd, timeout: 15000, encoding: "utf-8" });
    return { stdout: r.trim(), stderr: "" };
  } catch (e: any) {
    return {
      stdout: typeof e?.stdout === "string" ? e.stdout.trim() : "",
      stderr: typeof e?.stderr === "string" ? e.stderr.trim() : e?.message ?? String(e),
    };
  }
}

/**
 * #176 复查：argv 化消除了 shell 注入，但**以 `-` 开头的值仍会被 git 当成选项**
 * （如分支名传 `-D` 会被解释成删除分支）。这里统一拦住。
 * @param value 待校验的 ref / remote 名
 * @param label 出错时给用户的字段名
 * @returns 错误信息；合法时返回 null
 */
function checkRefLike(value: string | undefined, label: string): string | null {
  if (!value || !value.trim()) return `${label} 不能为空`;
  if (value.trim().startsWith("-")) {
    return `${label} 不能以 - 开头（会被 git 当作选项解析）：${value}`;
  }
  return null;
}

/**
 * git_branch - 分支管理（moderate）。
 *
 * 支持 list / create / switch / create_and_switch 四种操作；
 * create 与 switch 系列操作需要传入 name，缺少则报错。
 */
export const gitBranchTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "git_branch",
      description:
        "Git 分支管理。支持以下操作:\n" +
        "- list: 列出所有分支\n" +
        "- create: 创建新分支 (指定 name)\n" +
        "- switch: 切换到已有分支 (指定 name)\n" +
        "- create_and_switch: 创建并切换分支 (指定 name)\n" +
        "分支命名建议格式: YYMMDD-feat-描述 (如 260629-feat-add-login)。",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["list", "create", "switch", "create_and_switch"],
            description: "操作类型",
          },
          name: {
            type: "string",
            description: "分支名称 (create/switch/create_and_switch 时必填)",
          },
        },
        required: ["action"],
      },
    },
  },
  riskLevel: "moderate",
  requiresApproval: false,

  handler: async (params, ctx) => {
    const action = params.action as string;
    const name = params.name as string | undefined;
    const cwd = ctx.workspacePath;
    // #176 复查：分支名不得以 - 开头（argv 化后仍会被 git 当选项）
    if (name) {
      const bad = checkRefLike(name, "分支名");
      if (bad) return { success: false, output: "", error: bad };
    }

    switch (action) {
      case "list": {
        const r = runGit(cwd, ["branch", "-a", "--sort=-committerdate"]);
        return { success: true, output: r.stdout || "无分支" };
      }
      case "create": {
        if (!name) return { success: false, output: "", error: "缺少分支名" };
        const r = runGit(cwd, ["branch", name]);
        if (r.stderr) return { success: false, output: "", error: r.stderr };
        return { success: true, output: `分支 ${name} 已创建` };
      }
      case "switch": {
        if (!name) return { success: false, output: "", error: "缺少分支名" };
        const r = runGit(cwd, ["checkout", name]);
        if (r.stderr && !r.stdout) return { success: false, output: "", error: r.stderr };
        return { success: true, output: r.stderr || r.stdout || `已切换到 ${name}` };
      }
      case "create_and_switch": {
        if (!name) return { success: false, output: "", error: "缺少分支名" };
        const r = runGit(cwd, ["checkout", "-b", name]);
        if (r.stderr && !r.stdout) return { success: false, output: "", error: r.stderr };
        return { success: true, output: r.stderr || r.stdout || `已创建并切换到 ${name}` };
      }
      default:
        return { success: false, output: "", error: `未知操作: ${action}` };
    }
  },
};

/**
 * git_push - 推送到远程（dangerous，需用户确认）。
 *
 * 支持 push / push_upstream / create_mr 三种操作。
 * create_mr 会先推送并尽量用 GitLab（`-o merge_request.create`）或
 * GitHub CLI（`gh pr create`）创建合并请求，失败则回退为仅推送。
 */
export const gitPushTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "git_push",
      description:
        "推送当前分支到远程仓库。支持以下操作:\n" +
        "- push: 推送到远程 (git push)\n" +
        "- push_upstream: 首次推送并设置上游 (git push -u origin branch)\n" +
        "- create_mr: 尝试推送并使用 GitLab/GitHub CLI 创建合并请求\n" +
        "默认推送当前分支。",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["push", "push_upstream", "create_mr"],
            description: "操作类型",
          },
          remote: { type: "string", description: "远程仓库名，默认 origin" },
          branch: { type: "string", description: "分支名，默认当前分支" },
        },
        required: ["action"],
      },
    },
  },
  riskLevel: "dangerous",
  requiresApproval: true,

  handler: async (params, ctx) => {
    const action = params.action as string;
    const remote = (params.remote as string) || "origin";
    const branch = params.branch as string | undefined;
    const cwd = ctx.workspacePath;
    // #176 复查：remote / 显式 branch 同样拦住 - 开头
    const badRemote = checkRefLike(remote, "远程名");
    if (badRemote) return { success: false, output: "", error: badRemote };
    if (branch) {
      const badBranch = checkRefLike(branch, "分支名");
      if (badBranch) return { success: false, output: "", error: badBranch };
    }

    if (!branch) {
      const b = runGit(cwd, ["branch", "--show-current"]);
      if (b.stderr) return { success: false, output: "", error: `无法获取当前分支: ${b.stderr}` };
      params.branch = b.stdout;
    }
    const b = (params.branch as string) || branch || "";

    switch (action) {
      case "push": {
        const r = runGit(cwd, ["push", remote, b]);
        return {
          success: !r.stderr.includes("fatal") && !r.stderr.includes("error"),
          output: r.stdout || r.stderr,
          error: r.stderr.includes("fatal") ? r.stderr : undefined,
        };
      }
      case "push_upstream": {
        const r = runGit(cwd, ["push", "-u", remote, b]);
        return {
          success: !r.stderr.includes("fatal") && !r.stderr.includes("error"),
          output: r.stdout || r.stderr,
          error: r.stderr.includes("fatal") ? r.stderr : undefined,
        };
      }
      case "create_mr": {
        let r = runGit(cwd, ["push", "-u", remote, b]);
        if (r.stderr.includes("fatal") || r.stderr.includes("error"))
          return { success: false, output: "", error: r.stderr };

        const lastMsg = runGit(cwd, ["log", "-1", "--format=%s"]);
        const mrTitle = (lastMsg.stdout || "auto: merge request").slice(0, 80);

        const gl = runGit(cwd, [
          "push",
          "-u",
          remote,
          b,
          "-o",
          "merge_request.create",
          "-o",
          `merge_request.title=${mrTitle}`,
        ]);
        if (!gl.stderr.includes("fatal") && !gl.stderr.includes("error"))
          return { success: true, output: `推送成功，已创建 MR: ${mrTitle}` };

        const gh = runGit(cwd, ["push", "-u", remote, b]);
        if (gh.stderr.includes("fatal")) return { success: false, output: "", error: gh.stderr };
        // #173：原来的 `2>/dev/null || echo "gh not available"` 依赖 shell；改 argv 后
        // 由代码判断失败（git pr 别名不存在时 execFileSync 会抛错并被 runGit 归集到 stderr）
        const pr = runGit(cwd, ["pr", "create", "--title", mrTitle, "--head", b, "--base", "main"]);
        const prNote = pr.stderr ? "（gh CLI / git pr 别名不可用，已跳过 PR 创建）" : pr.stdout;
        return { success: true, output: `推送成功。${prNote}` };
      }
      default:
        return { success: false, output: "", error: `未知操作: ${action}` };
    }
  },
};

/**
 * 创建所有 Git 扩展工具。
 *
 * @returns Git 扩展工具数组（branch / push）
 */
export function createGitExtendedTools(): Tool[] {
  return [gitBranchTool, gitPushTool];
}
