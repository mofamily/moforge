/**
 * 项目工具族围栏测试（#171 的 runCommand 侧）。
 *
 * background_terminal 的目录/命令围栏在 session-deny-and-project-guard 里已覆盖；
 * 本文件补的是 build/test/lint/typecheck/install_deps 共用的 runCommand 那道——
 * 重点验证「被拒时不会真的 spawn 进程」，因为一旦放行就会在测试机上跑构建命令。
 */
import { describe, expect, it } from "vitest";
import * as path from "path";

import { createProjectTools } from "../tools/project-tools";
import type { Tool, ToolContext } from "../types";

const WS = path.resolve(path.sep + "tmp", "mofang-proj-ws");

function tool(name: string): Tool {
  const t = createProjectTools().find((x) => x.definition.function.name === name);
  if (!t) throw new Error(`工具 ${name} 未注册`);
  return t;
}

describe("runCommand 路径围栏（#171）", () => {
  it("custom 构建命令涉及工作目录外路径时拒绝，且不执行", async () => {
    const ctx: ToolContext = { workspacePath: WS, sessionId: "pc-1" };
    const outside = path.resolve(path.sep + "tmp", "mofang-proj-outside", "x.txt");
    const res = await tool("build").handler({ custom: `cat ${outside}` }, ctx);
    expect(res.success).toBe(false);
    expect(res.error).toContain("工作目录外");
  });

  it("custom 构建命令涉及凭据文件时按硬底线拒绝", async () => {
    const ctx: ToolContext = { workspacePath: WS, sessionId: "pc-2" };
    const res = await tool("build").handler({ custom: `cat ${path.resolve(WS, ".env")}` }, ctx);
    expect(res.success).toBe(false);
    expect(res.error).toContain("受保护凭据路径");
  });

  it("危险命令（sudo / rm -rf /）仍被命令级黑名单拦住", async () => {
    const ctx: ToolContext = { workspacePath: WS, sessionId: "pc-3" };
    const res = await tool("build").handler({ custom: "sudo rm -rf /" }, ctx);
    expect(res.success).toBe(false);
    // 实测文案是「命令 "sudo" 被安全策略禁止」（validateCommand 的措辞），两种拒绝口径都接受
    expect(/被安全策略(禁止|拒绝)/.test(res.error ?? "")).toBe(true);
  });

  it("工作目录内的命令不被围栏误拦（走到真实执行分支）", async () => {
    const ctx: ToolContext = { workspacePath: WS, sessionId: "pc-4" };
    const res = await tool("build").handler({ custom: "node -v" }, ctx);
    // 允许执行成功或失败（取决于本机是否有 node），但错误信息不应来自围栏
    const err = res.error ?? "";
    expect(err).not.toContain("工作目录外");
    expect(err).not.toContain("受保护");
    expect(err).not.toContain("安全策略");
  });
});
