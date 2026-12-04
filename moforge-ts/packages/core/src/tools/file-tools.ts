/**
 * 文件操作工具集
 *
 * 提供 AI Agent 进行文件操作的基础能力：
 * - read_file:   读取文件内容（支持分段读取大文件）
 * - write_file:  创建或覆盖写入文件
 * - edit_file:   精确字符串替换（最安全的编辑方式）
 * - list_files:  列出目录内容
 *
 * 安全设计原则：
 * 1. 所有文件操作限制在 workspacePath 目录内（路径穿越防护）
 * 2. edit_file 使用精确字符串匹配，避免破坏文件
 * 3. write_file 在写入前检查路径合法性
 *
 * 参考：opencode 的文件工具设计
 * https://github.com/anomalyco/opencode
 */

import * as fs from "fs";
import * as path from "path";
import type { Tool, ToolContext, ToolResult } from "../types";
import { WorkspaceAuthorizer } from "../security/workspace-auth";
import { realResolveWithin } from "../security/real-path";
import { checkProtectedPath } from "../security/protected-path";

/**
 * 创建所有文件工具
 */
export function createFileTools(): Tool[] {
  return [readFileTool, writeFileTool, editFileTool, listFilesTool, deleteFileTool];
}

/**
 * 安全检查：验证文件路径在允许的工作目录内（并防符号链接穿越）
 *
 * 防止 LLM 通过 ../ 等路径穿越，或通过符号链接（symlink -> /etc）逃逸访问工作目录外的文件。
 * 类比：Java SecurityManager 的文件访问控制。
 */
function resolveSafePath(filePath: string, context: ToolContext): string {
  // 将相对路径转为绝对路径
  const absolute = path.isAbsolute(filePath)
    ? path.resolve(filePath)
    : path.resolve(context.workspacePath, filePath);

  // 授权边界：必须在工作目录，或经 env/approve 授权的目录内
  const auth = new WorkspaceAuthorizer(context.workspacePath, context.sessionId);
  const verdict = auth.assertWithin(absolute);
  if (!verdict.ok) {
    throw new Error(`路径越界: "${filePath}" 不在工作目录或授权目录内 (请求绝对路径: ${verdict.requestedDir})`);
  }

  // 符号链接 TOCTOU：解析真实路径，确保真实落点仍在授权边界内（防止 symlink 指向 /etc 等目录逃逸）
  const real = realResolveWithin(absolute);
  const realVerdict = auth.assertWithin(real);
  if (!realVerdict.ok) {
    throw new Error(`路径越界(symlink): "${filePath}" 经符号链接解析后逃出授权目录 (${real})`);
  }

  checkProtectedPath(real);
  return absolute;
}

// ---- 读取文件工具 ----

const readFileTool: Tool = {
  definition: {
    type: "function" as const,
    function: {
      name: "read_file",
      description: "读取指定文件的内容。支持分段读取大文件（通过 offset 和 limit 参数）。",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "文件路径（相对于项目根目录）",
          },
          offset: {
            type: "number",
            description: "起始行号（从 1 开始），不传则从第一行开始",
          },
          limit: {
            type: "number",
            description: "读取的最大行数，不传则读取全部",
          },
        },
        required: ["path"],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,
  handler: async (params: Record<string, unknown>, context: ToolContext): Promise<ToolResult> => {
    const filePath = params.path as string;
    const offset = (params.offset as number) || 0;
    const limit = (params.limit as number) || 2000;

    try {
      const absolutePath = resolveSafePath(filePath, context);

      if (!fs.existsSync(absolutePath)) {
        return { success: false, output: "", error: `文件不存在: ${filePath}` };
      }

      const stat = fs.statSync(absolutePath);
      if (stat.isDirectory()) {
        return { success: false, output: "", error: `${filePath} 是目录，不是文件` };
      }

      const content = fs.readFileSync(absolutePath, "utf-8");
      const lines = content.split("\n");

      // 分段读取
      const start = Math.max(0, offset);
      const end = limit ? Math.min(lines.length, start + limit) : lines.length;
      const selectedLines = lines.slice(start, end);

      // 给每行加上行号，方便 LLM 定位
      const numbered = selectedLines.map((line, i) => `${start + i + 1}: ${line}`).join("\n");

      return {
        success: true,
        output: `文件: ${filePath} (共 ${lines.length} 行, 显示 ${start + 1}-${end} 行)\n\n${numbered}`,
        metadata: { totalLines: lines.length, displayed: selectedLines.length },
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

// ---- 写入文件工具 ----

const writeFileTool: Tool = {
  definition: {
    type: "function" as const,
    function: {
      name: "write_file",
      description: "创建新文件或覆盖写入已有文件。注意：会覆盖已有文件的所有内容。",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "文件路径（相对于项目根目录）",
          },
          content: {
            type: "string",
            description: "要写入的文件内容",
          },
        },
        required: ["path", "content"],
      },
    },
  },
  // §4.8 三段式权限：写入是"改变用户工作区"的操作，属可信任渐进的 risky 段，
  // 不能标 safe（标 safe 会直接绕过工具门 → 信任渐进永远拿不到种子，用户也无从授权）。
  riskLevel: "moderate",
  requiresApproval: false,
  handler: async (params: Record<string, unknown>, context: ToolContext): Promise<ToolResult> => {
    const filePath = params.path as string;
    const content = params.content as string;

    try {
      const absolutePath = resolveSafePath(filePath, context);

      // 确保父目录存在
      const dir = path.dirname(absolutePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      const existed = fs.existsSync(absolutePath);
      const oldContent = existed ? fs.readFileSync(absolutePath, "utf-8") : "";
      fs.writeFileSync(absolutePath, content, "utf-8");

      // §6.3/§6.10:下发文件改动（带 old/new 供 Inline Diff）
      context.onFileChanged?.(filePath, existed ? "modify" : "create", oldContent, content);

      const action = existed ? "已覆盖" : "已创建";
      return {
        success: true,
        output: `${action}文件: ${filePath} (${content.length} 字符)`,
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

// ---- 编辑文件工具（精确字符串替换） ----

const editFileTool: Tool = {
  definition: {
    type: "function" as const,
    function: {
      name: "edit_file",
      description: "在文件中精确替换指定字符串。每次替换第一个匹配项，如需替换多个请多次调用。",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "文件路径（相对于项目根目录）",
          },
          oldString: {
            type: "string",
            description: "要替换的原始字符串（必须与文件中的内容完全一致，包括缩进和空白）",
          },
          newString: {
            type: "string",
            description: "替换后的新字符串",
          },
        },
        required: ["path", "oldString", "newString"],
      },
    },
  },
  // §4.8 三段式权限：同 write_file，编辑是改动工作区的 risky 段操作
  riskLevel: "moderate",
  requiresApproval: false,
  handler: async (params: Record<string, unknown>, context: ToolContext): Promise<ToolResult> => {
    const filePath = params.path as string;
    const oldString = params.oldString as string;
    const newString = params.newString as string;

    try {
      const absolutePath = resolveSafePath(filePath, context);

      if (!fs.existsSync(absolutePath)) {
        return { success: false, output: "", error: `文件不存在: ${filePath}` };
      }

      const content = fs.readFileSync(absolutePath, "utf-8");

      // 精确匹配替换
      if (!content.includes(oldString)) {
        return {
          success: false,
          output: "",
          error: `在文件中未找到指定的原始字符串。请确认字符串内容完全一致（包括空格、缩进、换行）。`,
        };
      }

      // 只替换第一个匹配项（防止意外修改多处）
      const newContent = content.replace(oldString, newString);
      fs.writeFileSync(absolutePath, newContent, "utf-8");

      // §6.3/§6.10:下发文件改动（带 old/new 供 Inline Diff）
      context.onFileChanged?.(filePath, "modify", content, newContent);

      return {
        success: true,
        output: `已编辑文件: ${filePath}`,
        metadata: {
          oldLength: oldString.length,
          newLength: newString.length,
          changeType: oldString.length > newString.length ? "删除" : "新增",
        },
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

// ---- 删除文件工具 ----

const deleteFileTool: Tool = {
  definition: {
    type: "function" as const,
    function: {
      name: "delete_file",
      description: "删除指定文件。此操作不可逆，需要用户确认。",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "要删除的文件路径（相对于项目根目录）",
          },
        },
        required: ["path"],
      },
    },
  },
  riskLevel: "dangerous",
  requiresApproval: true,
  handler: async (params, context) => {
    const filePath = params.path as string;
    if (!filePath) return { success: false, output: "", error: "缺少 path 参数" };

    try {
      const absolutePath = resolveSafePath(filePath, context);
      if (!fs.existsSync(absolutePath)) {
        return { success: false, output: "", error: `文件不存在: ${filePath}` };
      }
      const oldContent = fs.readFileSync(absolutePath, "utf-8");
      await fs.promises.unlink(absolutePath);
      // §6.3/§6.10:下发文件删除改动（old=newContent 空串，供 Inline Diff 展示整文件删除）
      context.onFileChanged?.(filePath, "delete", oldContent, "");
      return { success: true, output: `文件已删除: ${filePath}` };
    } catch (error: unknown) {
      return {
        success: false,
        output: "",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },
};

// ---- 列出目录文件工具 ----

const listFilesTool: Tool = {
  definition: {
    type: "function" as const,
    function: {
      name: "list_files",
      description: "列出指定目录下的文件和子目录。",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "目录路径（相对于项目根目录），不传则列出根目录",
          },
        },
        required: [],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,
  handler: async (params: Record<string, unknown>, context: ToolContext): Promise<ToolResult> => {
    const dirPath = (params.path as string) || ".";

    try {
      const absolutePath = resolveSafePath(dirPath, context);

      if (!fs.existsSync(absolutePath)) {
        return { success: false, output: "", error: `目录不存在: ${dirPath}` };
      }

      const entries = fs.readdirSync(absolutePath, { withFileTypes: true });
      const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name + "/");
      const files = entries.filter((e) => e.isFile()).map((e) => e.name);

      const result = [...dirs.sort(), ...files.sort()].join("\n");

      return {
        success: true,
        output: `目录: ${dirPath} (${entries.length} 项)\n\n${result}`,
        metadata: { total: entries.length, dirs: dirs.length, files: files.length },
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
