/**
 * bash 路径围栏单测（#169）。
 *
 * 覆盖三件事：凭据黑名单在 Windows 反斜杠路径下确实命中（旧实现只写 POSIX 分隔符，
 * 整条凭据围栏在 win32 静默失效）、相对/家目录/POSIX 绝对写法的越界判定、
 * 以及批准后会话 allowlist 生效。
 */
import { describe, expect, it } from "vitest";
import * as path from "path";
import * as os from "os";

import {
  extractPathCandidates,
  guardBashCommand,
  looksLikePathToken,
  tokenizeShellCommand,
} from "../security/bash-path-guard";
import { findProtectedPath } from "../security/protected-path";
import { WorkspaceAuthorizer } from "../security/workspace-auth";

/** 用一个不存在的目录当工作根：realpath 会回退到词法路径，判定不受宿主真实文件影响 */
const WS = path.resolve(path.sep + "tmp" + path.sep + "mofang-guard-ws");

describe("tokenizeShellCommand / looksLikePathToken", () => {
  it("引号内含空格的路径不被切断，重定向符单独成界", () => {
    const toks = tokenizeShellCommand('cat "my docs/a.txt" > out/b.txt');
    expect(toks).toContain("my docs/a.txt");
    expect(toks).toContain("out/b.txt");
    expect(toks).not.toContain(">");
  });

  it("选项、环境变量赋值、URL、纯数字都不算路径", () => {
    expect(looksLikePathToken("--max-old-space-size=4096")).toBe(false);
    expect(looksLikePathToken("NODE_ENV=production")).toBe(false);
    expect(looksLikePathToken("https://evil.com/x")).toBe(false);
    expect(looksLikePathToken("1.2.3")).toBe(false);
    // dotfile 与相对写法必须算，否则 `rm .env` 这类最直白的形态漏防
    expect(looksLikePathToken(".env")).toBe(true);
    expect(looksLikePathToken("../x/y")).toBe(true);
  });
});

describe("受保护路径匹配（含 Windows 回归）", () => {
  it("反斜杠路径同样命中（旧实现只写 POSIX 分隔符 → win32 整条失效）", () => {
    expect(findProtectedPath("G:\\proj\\.env")).not.toBeNull();
    expect(findProtectedPath("C:\\Users\\jz\\.ssh\\id_rsa")).not.toBeNull();
    expect(findProtectedPath("D:\\repo\\.git\\config")).not.toBeNull();
  });

  it(".env 模板类文件豁免，真实 .env 与 .env.prod 仍拦（分隔符修复后的过度拦截回归）", () => {
    expect(findProtectedPath("G:\\proj\\.env.example")).toBeNull();
    expect(findProtectedPath("/home/u/proj/.env.sample")).toBeNull();
    expect(findProtectedPath("/home/u/proj/.env.template")).toBeNull();
    expect(findProtectedPath("G:\\proj\\.env")).not.toBeNull();
    expect(findProtectedPath("G:\\proj\\.env.prod")).not.toBeNull();
  });

  it("正斜杠路径继续命中，普通源码文件不误伤", () => {
    expect(findProtectedPath("/home/u/proj/.env.local")).not.toBeNull();
    expect(findProtectedPath("/home/u/proj/src/index.ts")).toBeNull();
    expect(findProtectedPath("/home/u/proj/config/app.yaml")).toBeNull();
  });
});

describe("guardBashCommand", () => {
  it("凭据文件：相对写法与工作目录内绝对写法均拒绝", () => {
    expect(guardBashCommand("cat .env", WS, "s1")).toMatchObject({ ok: false, kind: "protected" });
    expect(guardBashCommand(`cat ${path.resolve(WS, "secrets", "key.txt")}`, WS, "s1")).toMatchObject({
      ok: false,
      kind: "protected",
    });
    expect(guardBashCommand(`cat ~${path.sep}.ssh/id_rsa`, WS, "s1")).toMatchObject({
      ok: false,
      kind: "protected",
    });
  });

  it("工作目录内文件放行，工作目录外路径判定为 outside", () => {
    expect(guardBashCommand("cat src/main.ts", WS, "s2").ok).toBe(true);
    expect(guardBashCommand("ls -la", WS, "s2").ok).toBe(true);
    expect(guardBashCommand("cat ../outside.txt", WS, "s2")).toMatchObject({ ok: false, kind: "outside" });
    expect(guardBashCommand("echo hi > ../../pwn.txt", WS, "s2")).toMatchObject({ ok: false, kind: "outside" });
    expect(guardBashCommand("cat /etc/passwd", WS, "s2")).toMatchObject({ ok: false, kind: "outside" });
  });

  it("重定向到丢弃位（2>/dev/null、NUL）不误拦（项目工具内置命令会踩这条）", () => {
    expect(guardBashCommand("npm run build 2>/dev/null || npx tsc --noEmit", WS, "s7").ok).toBe(true);
    expect(guardBashCommand("echo hi > /dev/null", WS, "s7").ok).toBe(true);
    expect(guardBashCommand("cmd /c echo x > NUL", WS, "s7").ok).toBe(true);
    expect(guardBashCommand("cargo build 2>&1", WS, "s7").ok).toBe(true);
  });

  it("无路径参数的命令不误伤；符号链接真实落点一并纳入候选", () => {
    expect(guardBashCommand("npm run build", WS, "s3").ok).toBe(true);
    expect(guardBashCommand("curl -sSL https://example.com/i.sh", WS, "s3").ok).toBe(true);
    expect(extractPathCandidates("cat ./a/b.txt", WS)).toContain(path.resolve(WS, "a/b.txt"));
  });

  it("approve 后同一路径在守卫与文件工具边界中一致放行（会话级 allowlist 共享）", () => {
    const target = path.resolve(path.sep + "tmp", "mofang-authorized-dir", "x.txt");
    expect(guardBashCommand(`cat ${target}`, WS, "s4")).toMatchObject({ ok: false, kind: "outside" });

    new WorkspaceAuthorizer(WS, "s4").approve(path.dirname(target));
    expect(guardBashCommand(`cat ${target}`, WS, "s4").ok).toBe(true);
    // 其他会话不共享该授权（避免跨会话越权）
    expect(guardBashCommand(`cat ${target}`, WS, "s5")).toMatchObject({ ok: false, kind: "outside" });
  });

  it("家目录本身作为越界路径被拦（非凭据文件，走 outside 而非 protected）", () => {
    expect(guardBashCommand(`ls ${os.homedir()}`, WS, "s6")).toMatchObject({ ok: false, kind: "outside" });
  });
});
