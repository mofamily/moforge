import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import * as os from "os";
import * as path from "path";

import { ProjectContextManager } from "../context/project-context";

/**
 * 每个用例都用独立的临时目录。
 *
 * 旧实现把规则文件直接写进共享的 `os.tmpdir()` 再在结尾 `unlinkSync`：
 * 用例之间互相污染（「不存在规则文件返回 null」只有在别的用例没留下文件时才碰巧通过），
 * 且断言用的 API 名 `loadAitoolrc` 在产品改名墨坊后已不存在（现为 `loadMofangrc`），整组长期红。
 */
function makeTmpProject(): string {
  return mkdtempSync(path.join(os.tmpdir(), "mofang-rc-"));
}

describe("ProjectContextManager - loadMofangrc", () => {
  it("解析标准 .moforgerc 格式（behavior / allowed_commands / allowed_paths / model）", async () => {
    const dir = makeTmpProject();
    try {
      writeFileSync(
        path.join(dir, ".moforgerc"),
        [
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
        ].join("\n"),
      );
      const config = await new ProjectContextManager(dir).loadMofangrc();
      expect(config).not.toBeNull();
      expect(config!.behavior).toContain("- 使用 TypeScript 编写代码");
      expect(config!.behavior).toContain("- 所有函数需要 JSDoc 注释");
      expect(config!.allowedCommands).toEqual(["git", "npm", "node", "cargo"]);
      expect(config!.allowedPaths).toEqual(["src/", "tests/"]);
      expect(config!.model).toBe("qwen-plus");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("空规则文件返回空 behavior", async () => {
    const dir = makeTmpProject();
    try {
      writeFileSync(path.join(dir, ".moforgerc"), "");
      const config = await new ProjectContextManager(dir).loadMofangrc();
      expect(config).not.toBeNull();
      expect(config!.behavior).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("纯文本规则（无 section 头）全部归入 behavior", async () => {
    const dir = makeTmpProject();
    try {
      writeFileSync(path.join(dir, ".moforgerc"), "Use concise responses");
      const config = await new ProjectContextManager(dir).loadMofangrc();
      expect(config).not.toBeNull();
      expect(config!.behavior).toBe("Use concise responses");
      expect(config!.allowedCommands).toBeUndefined();
      expect(config!.model).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("兼容改名前的旧文件名 .aitoolrc", async () => {
    const dir = makeTmpProject();
    try {
      writeFileSync(path.join(dir, ".aitoolrc"), "# Behavior Rules\n- legacy rules");
      const config = await new ProjectContextManager(dir).loadMofangrc();
      expect(config).not.toBeNull();
      expect(config!.behavior).toContain("- legacy rules");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("目录内没有规则文件时返回 null", async () => {
    const dir = makeTmpProject();
    try {
      const config = await new ProjectContextManager(dir).loadMofangrc();
      expect(config).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("ProjectContextManager - listRuleFiles", () => {
  it("列出当前实现的 5 个规则文件名（含新旧两套品牌名）", async () => {
    const dir = makeTmpProject();
    try {
      const files = await new ProjectContextManager(dir).listRuleFiles();
      expect(files.map((f) => f.fileName)).toEqual([
        ".moforgerc",
        ".mofangrc",
        ".cursorrules",
        ".aitoolrc",
        ".aitoolrules",
      ]);
      // 空目录里都不存在
      expect(files.every((f) => !f.exists)).toBe(true);

      writeFileSync(path.join(dir, ".moforgerc"), "x");
      const after = await new ProjectContextManager(dir).listRuleFiles();
      const moforgerc = after.find((f) => f.fileName === ".moforgerc");
      expect(moforgerc?.exists).toBe(true);
      expect(moforgerc?.size).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
