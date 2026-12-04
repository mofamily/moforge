/**
 * 目录画像测试（#193）。
 *
 * 创建于 2026-10-30 18:40。
 *
 * 目标：证明「改动文件 + 命令」能被规则化提炼成技术栈/常用命令，重复事实去重，
 * 且渲染结果能注入 system prompt（长度受限、空画像返回空串）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { brandEnv } from "../config/env";
import { mkdtempSync, rmSync } from "fs";
import os from "os";
import path from "path";

const DIR = mkdtempSync(path.join(os.tmpdir(), "mofang-profile-"));
process.env.MOFORGE_PROFILE_DIR = DIR;

// 必须在设置 env 之后再 import（模块内 profileDir 每次调用读取 env，安全起见仍后置）
const {
  loadDirectoryProfile,
  recordDirectoryRound,
  renderDirectoryProfileForPrompt,
} = await import("../agent/directory-profile");

describe("#225 brandEnv 旧前缀回退", () => {
  it("MOFORGE_* 缺失时回退读 AI_TOOL_*；新名优先", () => {
    const k1 = "MOFORGE_BRANDENV_TEST";
    const k2 = "AI_TOOL_BRANDENV_TEST";
    delete process.env[k1];
    delete process.env[k2];
    try {
      process.env[k2] = "legacy";
      expect(brandEnv("BRANDENV_TEST")).toBe("legacy");
      process.env[k1] = "next";
      expect(brandEnv("BRANDENV_TEST")).toBe("next");
    } finally {
      delete process.env[k1];
      delete process.env[k2];
    }
  });
});

describe("#193 目录画像", () => {
  beforeAll(() => {
    process.env.MOFORGE_PROFILE_DIR = DIR;
  });

  afterAll(() => {
    try {
      rmSync(DIR, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    delete process.env.MOFORGE_PROFILE_DIR;
  });

  it("从文件与命令提炼技术栈，重复事实不重复记录", () => {
    const project = path.join(DIR, "proj-a");
    const first = recordDirectoryRound(project, {
      files: ["src/app.ts", "src/App.vue", "pom.xml"],
      commands: ["pnpm build", "mvn test"],
    });

    expect(first.role?.techStack).toEqual(expect.arrayContaining(["TypeScript", "Vue", "Maven/Gradle"]));
    const before = first.entries.length;

    const second = recordDirectoryRound(project, {
      files: ["src/app.ts"],
      commands: ["pnpm build"],
    });
    expect(second.entries.length).toBe(before);
  });

  it("渲染出的画像包含技术栈与常用命令，并带长度上限", () => {
    const project = path.join(DIR, "proj-b");
    recordDirectoryRound(project, {
      files: ["main.py"],
      commands: ["pytest -q"],
    });

    const text = renderDirectoryProfileForPrompt(project);
    expect(text).toContain("技术栈");
    expect(text).toContain("Python");
    expect(text).toContain("pytest");
    expect(text.length).toBeLessThanOrEqual(1200);

    expect(renderDirectoryProfileForPrompt("")).toBe("");
  });

  it("空目录返回空画像而不是报错", () => {
    const profile = loadDirectoryProfile(path.join(DIR, "never-used"));
    expect(profile.entries).toEqual([]);
    expect(profile.role?.techStack ?? []).toEqual([]);
  });
});
