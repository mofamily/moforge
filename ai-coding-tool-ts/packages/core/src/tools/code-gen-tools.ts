/**
 * 代码生成增强工具
 *
 * apply_patch  - 应用 unified diff patch 到文件
 * write_files  - 批量写入多个文件
 */
import * as path from "path";
import { promises as fs } from "fs";
import type { Tool, ToolContext } from "../index";

function resolveSafe(workspacePath: string, filePath: string): string {
  const resolved = path.resolve(workspacePath, filePath);
  if (!resolved.startsWith(path.resolve(workspacePath))) {
    throw new Error(`路径穿越拒绝: ${filePath}`);
  }
  return resolved;
}

function parseHunkHeader(header: string): { oldStart: number; oldCount: number; newStart: number; newCount: number } | null {
  const m = header.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
  if (!m) return null;
  return {
    oldStart: parseInt(m[1], 10),
    oldCount: m[2] ? parseInt(m[2], 10) : 1,
    newStart: parseInt(m[3], 10),
    newCount: m[4] ? parseInt(m[4], 10) : 1,
  };
}

interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: { type: "keep" | "add" | "remove"; content: string }[];
}

interface Patch {
  filePath: string;
  hunks: Hunk[];
}

function parsePatch(patchText: string): Patch | null {
  const lines = patchText.split("\n");
  let filePath: string | null = null;
  const hunks: Hunk[] = [];
  let currentHunk: Hunk | null = null;

  for (const line of lines) {
    if (line.startsWith("--- ")) {
      const p = line.slice(4).trim();
      filePath = p.replace(/^[ab]\//, "");
      continue;
    }
    if (line.startsWith("+++ ")) {
      const p = line.slice(4).trim();
      filePath = p.replace(/^[ab]\//, "");
      continue;
    }
    const hunkHeader = parseHunkHeader(line);
    if (hunkHeader) {
      if (currentHunk) hunks.push(currentHunk);
      currentHunk = { ...hunkHeader, lines: [] };
      continue;
    }
    if (currentHunk) {
      if (line.startsWith("+")) {
        currentHunk.lines.push({ type: "add", content: line.slice(1) });
      } else if (line.startsWith("-")) {
        currentHunk.lines.push({ type: "remove", content: line.slice(1) });
      } else if (line.startsWith(" ") || line === "") {
        currentHunk.lines.push({ type: "keep", content: line.startsWith(" ") ? line.slice(1) : "" });
      }
    }
  }

  if (currentHunk) hunks.push(currentHunk);
  if (!filePath || hunks.length === 0) return null;
  return { filePath, hunks };
}

function applyHunk(originalLines: string[], hunk: Hunk): string[] {
  const result: string[] = [];
  let origIdx = hunk.oldStart - 1;

  for (let i = 0; i < origIdx; i++) {
    if (i < originalLines.length) result.push(originalLines[i]);
  }

  let origPos = origIdx;
  for (const hunkLine of hunk.lines) {
    if (hunkLine.type === "keep") {
      if (origPos < originalLines.length && originalLines[origPos] === hunkLine.content) {
        result.push(originalLines[origPos]);
        origPos++;
      } else {
        result.push(hunkLine.content);
      }
    } else if (hunkLine.type === "remove") {
      if (origPos < originalLines.length && originalLines[origPos] === hunkLine.content) {
        origPos++;
      }
    } else if (hunkLine.type === "add") {
      result.push(hunkLine.content);
    }
  }

  for (let i = origPos; i < originalLines.length; i++) {
    result.push(originalLines[i]);
  }

  return result;
}

function applyPatchToContent(originalContent: string, patch: Patch): { content: string; added: number; removed: number } {
  const originalLines = originalContent.split("\n");
  let currentLines = [...originalLines];
  let totalAdded = 0;
  let totalRemoved = 0;

  for (const hunk of patch.hunks) {
    currentLines = applyHunk(currentLines, hunk);
    totalAdded += hunk.newCount;
    totalRemoved += hunk.oldCount;
  }

  return {
    content: currentLines.join("\n"),
    added: totalAdded,
    removed: totalRemoved,
  };
}

// ============================================================

export function createApplyPatchTool(): Tool {
  return {
    definition: {
      type: "function" as const,
      function: {
        name: "apply_patch",
        description:
          "应用 unified diff patch 到文件。输入 patch 文本（git diff 格式），修改目标文件。适用于对现有文件进行部分修改，避免重写整个文件。",
        parameters: {
          type: "object",
          properties: {
            filePath: {
              type: "string",
              description: "目标文件的相对路径",
            },
            patch: {
              type: "string",
              description:
                "unified diff 格式的 patch 文本。格式示例:\n--- a/file.ts\n+++ b/file.ts\n@@ -1,5 +1,6 @@\n unchanged line\n-deleted line\n+added line\n unchanged line",
            },
          },
          required: ["filePath", "patch"],
        },
      },
    },
    riskLevel: "moderate",
    requiresApproval: false,
    handler: async (params: Record<string, unknown>, context: ToolContext) => {
      const filePath = String(params.filePath || "");
      const patchText = String(params.patch || "");

      if (!filePath || !patchText) {
        return { success: false, output: "", error: "filePath 和 patch 参数必填" };
      }

      try {
        const absPath = resolveSafe(context.workspacePath, filePath);
        const originalContent = await fs.readFile(absPath, "utf-8").catch(() => null);
        if (originalContent === null) {
          return { success: false, output: "", error: `文件不存在: ${filePath}` };
        }

        const patch = parsePatch(patchText);
        if (!patch) {
          return { success: false, output: "", error: "无法解析 patch 文本，请确认格式正确 (unified diff)" };
        }

        if (patch.filePath !== filePath && !filePath.endsWith(patch.filePath)) {
          await fs.writeFile(absPath, patchText, "utf-8");
          return { success: true, output: `已写入 patch 内容到 ${filePath}` };
        }

        const result = applyPatchToContent(originalContent, patch);
        await fs.writeFile(absPath, result.content, "utf-8");

        return {
          success: true,
          output: `patch 已应用: +${result.added} 行添加, -${result.removed} 行删除`,
        };
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        return { success: false, output: "", error: `apply_patch 失败: ${msg}` };
      }
    },
  };
}

export function createWriteFilesTool(): Tool {
  return {
    definition: {
      type: "function" as const,
      function: {
        name: "write_files",
        description:
          "批量写入多个文件。接受文件路径和内容的数组，一次性创建或更新多个文件。适用于需要同时创建/修改多个文件的场景。",
        parameters: {
          type: "object",
          properties: {
            files: {
              type: "array",
              description: "要写入的文件列表",
              items: {
                type: "object",
                properties: {
                  path: { type: "string", description: "文件的相对路径" },
                  content: { type: "string", description: "文件内容" },
                },
                required: ["path", "content"],
              },
            },
          },
          required: ["files"],
        },
      },
    },
    riskLevel: "moderate",
    requiresApproval: false,
    handler: async (params: Record<string, unknown>, context: ToolContext) => {
      const files = params.files as { path: string; content: string }[] | undefined;
      if (!files || !Array.isArray(files) || files.length === 0) {
        return { success: false, output: "", error: "files 参数必填且不能为空" };
      }

      const results: string[] = [];
      for (const file of files) {
        try {
          const absPath = resolveSafe(context.workspacePath, file.path);
          const dir = path.dirname(absPath);
          await fs.mkdir(dir, { recursive: true });
          await fs.writeFile(absPath, file.content, "utf-8");
          results.push(`OK: ${file.path}`);
        } catch (error: unknown) {
          const msg = error instanceof Error ? error.message : String(error);
          results.push(`FAIL: ${file.path} - ${msg}`);
        }
      }

      return {
        success: true,
        output: `批量写入完成:\n${results.join("\n")}`,
      };
    },
  };
}

export function createCodeGenTools(): Tool[] {
  return [createApplyPatchTool(), createWriteFilesTool()];
}
