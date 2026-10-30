/**
 * 代码搜索工具集
 *
 * 提供高效的项目代码搜索能力：
 * - grep:       全文正则搜索（类似 ripgrep）
 * - glob:       文件名模式匹配（类似 find）
 * - read_lints: 读取 linter 错误（Phase 3 实现）
 *
 * 为什么不用 Node.js 自带的 fs 做搜索？
 * 因为大型项目可能有数万个文件，逐个读取太慢。
 * 更好的方式是用 ripgrep (rg) 等专用工具，
 * Phase 1 先用 Node.js 实现简单版本，Phase 3 替换为 rg。
 */

import * as fs from "fs";
import * as path from "path";
import type { Tool, ToolContext, ToolResult } from "../types";
import { WorkspaceAuthorizer } from "../security/workspace-auth";

/**
 * 创建所有搜索工具
 */
export function createSearchTools(): Tool[] {
  return [grepTool, globTool];
}

// ---- Grep 工具（全文搜索） ----

const grepTool: Tool = {
  definition: {
    type: "function" as const,
    function: {
      name: "grep",
      description:
        "在项目文件中搜索匹配指定正则表达式的内容。返回匹配的文件路径、行号和内容。" +
        "适合查找函数定义、变量引用、API 端点等。",
      parameters: {
        type: "object",
        properties: {
          pattern: {
            type: "string",
            description: "正则表达式搜索模式",
          },
          include: {
            type: "string",
            description: '文件类型过滤（如 "*.ts", "*.java"），支持 glob 模式',
          },
          path: {
            type: "string",
            description: "搜索目录（相对于项目根目录），不传则搜索整个项目",
          },
        },
        required: ["pattern"],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,

  handler: async (params: Record<string, unknown>, context: ToolContext): Promise<ToolResult> => {
    const pattern = params.pattern as string;
    const include = params.include as string | undefined;
    const searchPath = (params.path as string) || ".";

    try {
      // 边界防护：将搜索路径解析到工作目录或经授权目录内，越界则拒绝（防止越过 workspacePath 搜索工作目录外文件）。
      const absolutePath = path.resolve(context.workspacePath, searchPath);
      const auth = new WorkspaceAuthorizer(context.workspacePath, context.sessionId);
      const verdict = auth.assertWithin(absolutePath);
      if (!verdict.ok) {
        return {
          success: false,
          output: "",
          error: `路径越界: "${searchPath}" 不在工作目录或授权目录内 (请求绝对路径: ${verdict.requestedDir})`,
        };
      }
      const regex = new RegExp(pattern, "g");

      // 递归搜索文件
      const results: string[] = [];
      const maxResults = 50; // 最多返回 50 条匹配
      const excludeDirs = new Set([
        "node_modules",
        ".git",
        "dist",
        "build",
        "target",
        ".next",
        ".nuxt",
        "__pycache__",
        ".venv",
        "venv",
      ]);

      searchDir(
        absolutePath,
        regex,
        include,
        excludeDirs,
        results,
        maxResults,
        context.workspacePath,
      );

      if (results.length === 0) {
        return { success: true, output: `未找到匹配 "${pattern}" 的内容` };
      }

      return {
        success: true,
        output: `搜索 "${pattern}": 找到 ${results.length} 条匹配\n\n${results.join("\n")}`,
        metadata: { matchCount: results.length },
      };
    } catch (error: unknown) {
      return {
        success: false,
        output: "",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },
};

/**
 * 递归搜索目录中的文件
 */
function searchDir(
  dir: string,
  regex: RegExp,
  includePattern: string | undefined,
  excludeDirs: Set<string>,
  results: string[],
  maxResults: number,
  workspacePath: string,
): void {
  if (results.length >= maxResults) return;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // 跳过无法访问的目录
  }

  for (const entry of entries) {
    if (results.length >= maxResults) return;

    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (!excludeDirs.has(entry.name) && !entry.name.startsWith(".")) {
        searchDir(fullPath, regex, includePattern, excludeDirs, results, maxResults, workspacePath);
      }
    } else if (entry.isFile()) {
      // 文件类型过滤
      if (includePattern && !matchGlob(entry.name, includePattern)) {
        continue;
      }

      try {
        const content = fs.readFileSync(fullPath, "utf-8");
        const lines = content.split("\n");

        for (let i = 0; i < lines.length && results.length < maxResults; i++) {
          if (regex.test(lines[i])) {
            // 重新执行（因为 test 会改变 lastIndex）
            regex.lastIndex = 0;
            const relativePath = path.relative(workspacePath, fullPath);
            results.push(`${relativePath}:${i + 1}: ${lines[i].trim()}`);
          }
        }
      } catch {
        // 跳过无法读取的文件（如二进制文件）
      }
    }
  }
}

/**
 * 简单的 glob 模式匹配
 */
function matchGlob(filename: string, pattern: string): boolean {
  // 将 glob 转为正则：* → .*, ? → .
  const regexStr = pattern.replace(/\./g, "\\.").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${regexStr}$`).test(filename);
}

// ---- Glob 工具（文件名搜索） ----

const globTool: Tool = {
  definition: {
    type: "function" as const,
    function: {
      name: "glob",
      description:
        "根据文件名模式搜索文件。支持通配符 * 和 **。" +
        '例如："**/*.ts" 搜索所有 TypeScript 文件，"src/**/*.vue" 搜索 src 下的所有 Vue 文件。',
      parameters: {
        type: "object",
        properties: {
          pattern: {
            type: "string",
            description: 'Glob 文件名模式（如 "**/*.ts", "src/**/*.java"）',
          },
          path: {
            type: "string",
            description: "搜索根目录（相对于项目根目录），不传则搜索整个项目",
          },
        },
        required: ["pattern"],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,

  handler: async (params: Record<string, unknown>, context: ToolContext): Promise<ToolResult> => {
    const pattern = params.pattern as string;
    const searchPath = (params.path as string) || ".";

    try {
      const absolutePath = path.resolve(context.workspacePath, searchPath);
      const auth = new WorkspaceAuthorizer(context.workspacePath, context.sessionId);
      const verdict = auth.assertWithin(absolutePath);
      if (!verdict.ok) {
        return {
          success: false,
          output: "",
          error: `路径越界: "${searchPath}" 不在工作目录或授权目录内 (请求绝对路径: ${verdict.requestedDir})`,
        };
      }
      const results: string[] = [];
      const excludeDirs = new Set(["node_modules", ".git", "dist", "build", "target"]);

      globSearch(absolutePath, pattern, excludeDirs, results, 100, context.workspacePath);

      if (results.length === 0) {
        return { success: true, output: `未找到匹配 "${pattern}" 的文件` };
      }

      return {
        success: true,
        output: `匹配 "${pattern}": 找到 ${results.length} 个文件\n\n${results.join("\n")}`,
        metadata: { matchCount: results.length },
      };
    } catch (error: unknown) {
      return {
        success: false,
        output: "",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },
};

/**
 * Glob 递归搜索
 */
function globSearch(
  dir: string,
  pattern: string,
  excludeDirs: Set<string>,
  results: string[],
  maxResults: number,
  workspacePath: string,
): void {
  if (results.length >= maxResults) return;

  // 将 glob 模式拆分为路径段
  // "src/**/*.ts" → ["src", "**", "*.ts"]
  const segments = pattern.split("/");

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (results.length >= maxResults) return;

    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (excludeDirs.has(entry.name) || entry.name.startsWith(".")) continue;
      globSearch(fullPath, pattern, excludeDirs, results, maxResults, workspacePath);
    } else if (entry.isFile()) {
      const relativePath = path.relative(workspacePath, fullPath);
      if (matchGlob(relativePath, pattern)) {
        results.push(relativePath);
      }
    }
  }
}
