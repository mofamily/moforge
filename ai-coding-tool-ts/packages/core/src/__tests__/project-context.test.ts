import { describe, it, expect } from "vitest";
import { writeFileSync, unlinkSync } from "fs";
import path from "path";
import os from "os";
import { ProjectContextManager } from "../context/project-context";

describe("ProjectContextManager - parseAitoolrc", () => {
  it("解析标准 .aitoolrc 格式", async () => {
    const ctx = new ProjectContextManager(os.tmpdir());
    const content = [
      "# Behavior Rules",
      "- 使用 TypeScript 编写代码",
      "- 所有函数需要 JSDoc 注释",
      "",
      "# Security",
      "allowed_commands: git, npm, node, cargo",
      "allowed_paths: src/, tests/",
      "",
      "# Settings",
      "model: qwen-plus",
    ].join("\n");

    writeFileSync(path.join(os.tmpdir(), ".aitoolrc"), content);

    const config = await ctx.loadAitoolrc();
    expect(config).not.toBeNull();
    expect(config!.behavior).toContain("- 使用 TypeScript 编写代码");
    expect(config!.behavior).toContain("- 所有函数需要 JSDoc 注释");
    expect(config!.allowedCommands).toEqual(["git", "npm", "node", "cargo"]);
    expect(config!.allowedPaths).toEqual(["src/", "tests/"]);
    expect(config!.model).toBe("qwen-plus");

    unlinkSync(path.join(os.tmpdir(), ".aitoolrc"));
  });

  it("空规则文件返回空 behavior", async () => {
    const ctx = new ProjectContextManager(os.tmpdir());
    writeFileSync(path.join(os.tmpdir(), ".aitoolrc"), "");

    const config = await ctx.loadAitoolrc();
    expect(config).not.toBeNull();
    expect(config!.behavior).toBe("");

    unlinkSync(path.join(os.tmpdir(), ".aitoolrc"));
  });

  it("纯文本规则（无 section 头）", async () => {
    const ctx = new ProjectContextManager(os.tmpdir());
    writeFileSync(path.join(os.tmpdir(), ".aitoolrc"), "Use concise responses");

    const config = await ctx.loadAitoolrc();
    expect(config).not.toBeNull();
    expect(config!.behavior).toBe("Use concise responses");
    expect(config!.allowedCommands).toBeUndefined();
    expect(config!.model).toBeUndefined();

    unlinkSync(path.join(os.tmpdir(), ".aitoolrc"));
  });

  it("不存在的规则文件返回 null", async () => {
    const ctx = new ProjectContextManager(os.tmpdir());
    const config = await ctx.loadAitoolrc();
    expect(config).toBeNull();
  });
});

describe("ProjectContextManager - listRuleFiles", () => {
  it("列出规则文件状态", async () => {
    const ctx = new ProjectContextManager(os.tmpdir());
    const files = await ctx.listRuleFiles();
    expect(files).toHaveLength(3);
    expect(files.map((f) => f.fileName)).toContain(".cursorrules");
    expect(files.map((f) => f.fileName)).toContain(".aitoolrc");
    expect(files.map((f) => f.fileName)).toContain(".aitoolrules");
  });
});
