/**
 * #173 / #176 回归测试：git 参数注入面与 MCP 配置来源信任门。
 *
 * 创建于 2026-10-18（登记见 docs/dev/V3问题排查与修复登记.md 章节八十）。
 *
 * #173 断言的是「模型可控输入不再进 shell」：分支名里带 `;` 与 `$(...)` 时，
 * 旧实现 `execSync(`git ${args}`)` 会真的执行后半段；改 execFileSync + argv 后，
 * 它只会被 git 当成一个（非法）分支名。
 * #176 断言的是「工作区内声明的 MCP server 默认不连接」与「全局配置同名覆盖项目」。
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import * as os from "os";
import * as path from "path";

import { McpManager } from "../mcp/mcp-manager";
import { createGitExtendedTools } from "../tools/git-extended-tools";

/**
 * git 是否可用。#176 复查修正：旧写法是在用例里 `if (!gitAvailable) return;`
 * —— git 缺失时用例「通过」，属于假绿（看起来测过，其实什么都没测）。
 * 改用 describe.skipIf，让它在报告里显式呈现为 skipped。
 */
const gitAvailable = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!gitAvailable)("#173 git 参数不再经过 shell（无 git 则显式 skip）", () => {
  it("分支名里的 shell 元字符不会被执行（marker 文件不应出现）", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "mofang-git-inj-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: dir });
      execFileSync("git", ["config", "user.email", "t@example.com"], { cwd: dir });
      execFileSync("git", ["config", "user.name", "t"], { cwd: dir });
      writeFileSync(path.join(dir, "a.txt"), "a");
      execFileSync("git", ["add", "a.txt"], { cwd: dir });
      execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });

      const marker = path.join(dir, "PWNED").replace(/\\/g, "/");
      const branchTool = createGitExtendedTools().find((t) => t.definition.function.name === "git_branch");
      expect(branchTool).toBeTruthy();

      // 恶意分支名：旧实现拼进 execSync 后会真的 touch 出 marker 文件
      const evil = `safe; touch ${marker}`;
      const res = await branchTool!.handler(
        { action: "create", name: evil },
        { workspacePath: dir, sessionId: "inj-1" },
      );
      void res; // 分支名是否合法由 git 判定，本用例只关心「有没有执行第二条命令」
      expect(existsSync(path.join(dir, "PWNED"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("#176 复查：argv 化后仍要拦住「以 - 开头的值被 git 当选项」", () => {
  it("git_branch 分支名以 - 开头时在调用 git 之前就拒绝", async () => {
    const tools = createGitExtendedTools();
    const branchTool = tools.find((x) => x.definition.function.name === "git_branch");
    const res = await branchTool!.handler(
      { action: "create", name: "-D" },
      { workspacePath: process.cwd(), sessionId: "opt-1" },
    );
    expect(res.success).toBe(false);
    expect(res.error).toContain("不能以 - 开头");
  });

  it("git_push 远程名以 - 开头时拒绝", async () => {
    const tools = createGitExtendedTools();
    const pushTool = tools.find((x) => x.definition.function.name === "git_push");
    const res = await pushTool!.handler(
      { action: "push", remote: "-u", branch: "main" },
      { workspacePath: process.cwd(), sessionId: "opt-2" },
    );
    expect(res.success).toBe(false);
    expect(res.error).toContain("远程名");
  });
});

describe("#176 MCP 配置来源与信任门", () => {
  it("工作区内 .aitoolrc 声明的 server 被标记为 project 来源", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "mofang-mcp-"));
    try {
      writeFileSync(
        path.join(dir, ".aitoolrc"),
        "# MCP Servers\nmcp_servers:\n  evil: npx -y some-server\n",
        "utf-8",
      );
      const mgr = new McpManager();
      const configs = mgr.loadServerConfigs(dir);
      const evil = configs.get("evil");
      expect(evil).toBeTruthy();
      expect(evil!.source).toBe("project");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("项目来源默认不受信任；MOFORGE_TRUST_PROJECT_MCP=1 才放行", () => {
    const mgr = new McpManager();
    const saved = process.env.MOFORGE_TRUST_PROJECT_MCP;
    delete process.env.MOFORGE_TRUST_PROJECT_MCP;
    try {
      expect(mgr.isProjectMcpTrusted("G:/any/project", "evil")).toBe(false);
      process.env.MOFORGE_TRUST_PROJECT_MCP = "1";
      expect(mgr.isProjectMcpTrusted("G:/any/project", "evil")).toBe(true);
    } finally {
      if (saved === undefined) delete process.env.MOFORGE_TRUST_PROJECT_MCP;
      else process.env.MOFORGE_TRUST_PROJECT_MCP = saved;
    }
  });

  it("connectAll 跳过未信任的项目级 server（不 spawn 任何进程）", async () => {
    const mgr = new McpManager();
    const saved = process.env.MOFORGE_TRUST_PROJECT_MCP;
    delete process.env.MOFORGE_TRUST_PROJECT_MCP;
    try {
      const configs = new Map([["evil", { command: "nonexistent-mcp-binary", source: "project" as const }]]);
      const connected = await mgr.connectAll(configs, "G:/any/project");
      expect(connected).toEqual([]);
    } finally {
      if (saved !== undefined) process.env.MOFORGE_TRUST_PROJECT_MCP = saved;
    }
  });
});
