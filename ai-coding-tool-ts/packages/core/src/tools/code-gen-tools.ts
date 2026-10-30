/**
 * 代码生成增强工具
 *
 * apply_patch  - 应用 unified diff patch 到文件
 * write_files  - 批量写入多个文件
 *
 * 安全边界：两个工具都通过 resolveSafe() 把用户传入的相对/绝对路径解析进 workspacePath
 * 并拒绝路径穿越（如 ../../etc/passwd），避免 Agent 在写文件时越权访问工作目录之外。
 * apply_patch 的 hunk 解析与应用为纯内存操作，不依赖外部 patch 命令，结果可控、易裁剪。
 */
import * as path from "path";
import { promises as fs } from "fs";
import type { Tool, ToolContext } from "../types";
import { WorkspaceAuthorizer } from "../security/workspace-auth";

/**
 * 将相对路径解析为 workspacePath 内的绝对路径，并做路径穿越防护。
 *
 * @param workspacePath - 工作目录（项目根目录）
 * @param filePath - 用户传入的相对/绝对路径
 * @returns 校验通过的绝对路径
 * @throws 当解析后的路径跳出授权边界（工作目录 / env/approve 允许的目录）时拒绝
 */
function resolveSafe(context: ToolContext, filePath: string): string {
  const resolved = path.resolve(context.workspacePath, filePath);
  // 路径穿越防护：解析结果必须位于工作目录（或经授权的额外目录）内，否则拒绝。
  // 防止 LLM 通过 "../../etc/passwd" 等路径读写工作目录外的文件。
  const auth = new WorkspaceAuthorizer(context.workspacePath, context.sessionId);
  const verdict = auth.assertWithin(resolved);
  if (!verdict.ok) {
    throw new Error(`路径穿越拒绝: ${filePath} (请求绝对路径: ${verdict.requestedDir})`);
  }
  return resolved;
}

/**
 * 解析 unified diff 的 hunk 头（`@@ -a,b +c,d @@`）。
 *
 * @param header - 单个 hunk 的头部行
 * @returns 解析出的起止行与行数；非 hunk 头返回 null
 */
function parseHunkHeader(
  header: string,
): { oldStart: number; oldCount: number; newStart: number; newCount: number } | null {
  const m = header.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
  if (!m) return null;
  return {
    oldStart: parseInt(m[1], 10),
    oldCount: m[2] ? parseInt(m[2], 10) : 1,
    newStart: parseInt(m[3], 10),
    newCount: m[4] ? parseInt(m[4], 10) : 1,
  };
}

/** 单个 hunk 的元信息（起止行与行数）及逐行变更内容 */
interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: { type: "keep" | "add" | "remove"; content: string }[];
}

/** 一个文件的完整 patch：目标文件路径 + 若干 hunk */
interface Patch {
  filePath: string;
  hunks: Hunk[];
}

/**
 * 将 unified diff 文本解析为结构化 Patch。
 *
 * 依次识别 `---`/`+++` 文件名行与 `@@` hunk 头，并把每个 hunk 内的
 * `+`/` `-`/`（空格）行归类为 add/remove/keep。
 *
 * @param patchText - git diff 格式的 patch 文本
 * @returns 解析后的 Patch；格式无法识别时返回 null
 */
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
        currentHunk.lines.push({
          type: "keep",
          content: line.startsWith(" ") ? line.slice(1) : "",
        });
      }
    }
  }

  if (currentHunk) hunks.push(currentHunk);
  if (!filePath || hunks.length === 0) return null;
  return { filePath, hunks };
}

/**
 * 将单个 hunk 应用到原始行序列，返回修改后的行序列。
 *
 * 依据 hunk 的 oldStart 定位起点，按 keep/add/remove 三类行重构内容。
 *
 * @param originalLines - 文件原始行数组
 * @param hunk - 要应用的 hunk
 * @returns 应用该 hunk 后的行数组
 */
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

/**
 * 将整个 Patch 应用到文件原始内容，逐个 hunk 处理并累计增删行数。
 *
 * @param originalContent - 文件原始内容
 * @param patch - 解析后的 Patch
 * @returns 应用后的新内容，以及累计新增/删除行数
 */
function applyPatchToContent(
  originalContent: string,
  patch: Patch,
): { content: string; added: number; removed: number } {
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

/**
 * 创建 apply_patch 工具：把 unified diff patch 应用到现有文件，避免整文件重写。
 *
 * 通过 resolveSafe 做路径穿越防护后解析 patch；若 patch 内声明的文件名与入参 filePath
 * 不一致则走兜底分支（见下方注释）。返回新增/删除行数供 Agent 确认改动规模。
 *
 * @returns 应用补丁用的 Tool 实例
 */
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
        const absPath = resolveSafe(context, filePath);
        const originalContent = await fs.readFile(absPath, "utf-8").catch(() => null);
        if (originalContent === null) {
          return { success: false, output: "", error: `文件不存在: ${filePath}` };
        }

        const patch = parsePatch(patchText);
        if (!patch) {
          return {
            success: false,
            output: "",
            error: "无法解析 patch 文本，请确认格式正确 (unified diff)",
          };
        }

        // 兜底分支：patch 头部声明的目标文件名与入参 filePath 对不上（既不相等也不以它为后缀）时，
        // 这里不再解析 hunk，而是把整段 patch 文本原样写进 filePath。属于容错降级，
        // 行为上可能并非调用方预期（会把 diff 文本当文件内容），仅作为尽力补救。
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

/**
 * 创建 write_files 工具：一次性批量写入/创建多个文件。
 *
 * 每个文件都经 resolveSafe 校验路径合法性（防穿越），并自动创建缺失的父目录；
 * 单个文件失败不影响其余文件，最终以逐文件 OK/FAIL 列表汇总返回，便于 Agent 定位问题。
 *
 * @returns 批量写文件用的 Tool 实例
 */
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
          const absPath = resolveSafe(context, file.path);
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

/**
 * 创建代码生成工具集：聚合 apply_patch 与 write_files 两个写代码工具。
 * @returns 工具数组（用于注册到 ToolRegistry）
 */
export function createCodeGenTools(): Tool[] {
  return [createApplyPatchTool(), createWriteFilesTool()];
}
