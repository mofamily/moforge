/**
 * #171 复查补充单测：会话级拒绝表 + 项目工具族的命令/目录围栏。
 *
 * 覆盖两个真实回归：用户拒过的路径不应被 LLM 重试时反复弹卡；
 * background_terminal 此前 cwd 由模型传入且 0 校验，可绕过 bash 围栏在任意目录跑任意命令。
 */
import { describe, expect, it } from "vitest";
import * as path from "path";

import { WorkspaceAuthorizer } from "../security/workspace-auth";
import { backgroundTerminalTool } from "../tools/project-tools";
import type { ToolContext } from "../types";

const WS = path.resolve(path.sep + "tmp" + path.sep + "mofang-audit-ws");

describe("WorkspaceAuthorizer 会话级拒绝表（#171）", () => {
  it("deny 后同路径及其子路径命中，兄弟目录不受影响", () => {
    const a = new WorkspaceAuthorizer(WS, "deny-1");
    const outside = path.resolve(path.sep + "tmp", "mofang-audit-outside");
    expect(a.isDenied(outside)).toBe(false);
    a.deny(outside);
    expect(a.isDenied(outside)).toBe(true);
    expect(a.isDenied(path.join(outside, "sub", "f.txt"))).toBe(true);
    expect(a.isDenied(path.resolve(path.sep + "tmp", "other-dir"))).toBe(false);
  });

  it("approve 会撤销该路径的历史拒绝（先拒后批不应继续被拦）", () => {
    const a = new WorkspaceAuthorizer(WS, "deny-2");
    const dir = path.resolve(path.sep + "tmp", "mofang-audit-flip");
    a.deny(dir);
    a.approve(dir);
    expect(a.isDenied(dir)).toBe(false);
    expect(a.isAuthorized(dir)).toBe(true);
    expect(a.isAuthorized(path.join(dir, "x.txt"))).toBe(true);
  });

  it("拒绝记录按 sessionId 隔离，不跨会话共享", () => {
    const target = path.resolve(path.sep + "tmp", "mofang-audit-iso");
    new WorkspaceAuthorizer(WS, "deny-3a").deny(target);
    expect(new WorkspaceAuthorizer(WS, "deny-3b").isDenied(target)).toBe(false);
  });

  it("undeny 精确撤销单条，不影响同会话其它拒绝", () => {
    const a = new WorkspaceAuthorizer(WS, "deny-4");
    const p1 = path.resolve(path.sep + "tmp", "a4-1");
    const p2 = path.resolve(path.sep + "tmp", "a4-2");
    a.deny(p1);
    a.deny(p2);
    a.undeny(p1);
    expect(a.isDenied(p1)).toBe(false);
    expect(a.isDenied(p2)).toBe(true);
  });
});

describe("background_terminal 围栏（#171）", () => {
  const ctx: ToolContext = { workspacePath: WS, sessionId: "bt-1" };
  const call = (command: string, cwd?: string) =>
    backgroundTerminalTool.handler({ command, cwd } as Record<string, unknown>, ctx);

  it("cwd 指向工作目录外即拒绝，不再 spawn", async () => {
    const r = await call("sleep 1", path.resolve(path.sep + "tmp", "mofang-audit-elsewhere"));
    expect(r.success).toBe(false);
    expect(r.error).toContain("进程目录越界被拒绝");
  });

  it("命令文本涉及工作目录外路径即拒绝", async () => {
    const r = await call("cat " + path.resolve(path.sep + "tmp", "mofang-audit-elsewhere", "x.txt"));
    expect(r.success).toBe(false);
    expect(r.error).toContain("工作目录外");
  });

  it("命令涉及凭据文件时按硬底线拒绝", async () => {
    const r = await call("cat " + path.resolve(WS, ".env"));
    expect(r.success).toBe(false);
    expect(r.error).toContain("受保护凭据路径");
  });

  it("授权过该目录后，目录边界这道放行（用命令侧拒绝证明，不真起进程）", async () => {
    const dir = path.resolve(path.sep + "tmp", "mofang-audit-approved");
    new WorkspaceAuthorizer(WS, "bt-2").approve(dir);
    const ctx2: ToolContext = { workspacePath: WS, sessionId: "bt-2" };
    const r = await backgroundTerminalTool.handler(
      {
        command: "cat " + path.resolve(path.sep + "tmp", "mofang-audit-elsewhere", "y.txt"),
        cwd: dir,
      } as Record<string, unknown>,
      ctx2,
    );
    // 若目录这道没放行，报的会是「进程目录越界被拒绝」；这里应只被命令侧拦住
    expect(r.success).toBe(false);
    expect(r.error ?? "").not.toContain("进程目录越界");
    expect(r.error ?? "").toContain("工作目录外");
  });
});
