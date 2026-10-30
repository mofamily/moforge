/**
 * rag_search - 语义代码搜索工具
 *
 * 替代传统 grep 的语义搜索方案。
 * Agent 通过自然语言描述搜索意图，而非正则表达式。
 *
 * 示例:
 *   rag_search(query="用户认证逻辑", topK=5)
 *   → 返回与"用户认证逻辑"语义最相近的代码片段
 */

import type { Tool, ToolContext, ToolResult } from "../types";
import { RagService } from "../rag/rag-service";
import * as path from "path";
import { WorkspaceAuthorizer } from "../security/workspace-auth";

/**
 * 创建 rag_search 语义搜索工具：把 RagService.search 封装为 Agent 可调用的 Tool。
 * @param ragService 已初始化的 RAG 服务（需先用 rag_index 建索引）
 * @returns 语义搜索 Tool（riskLevel='safe'，无需人工批准）
 */
export function createRagTool(ragService: RagService): Tool {
  return {
    definition: {
      type: "function" as const,
      function: {
        name: "rag_search",
        description:
          "语义搜索代码库。用自然语言描述你要找的代码，返回语义最相关的文件和代码片段。" +
          "适用于无法用 grep 关键词精确匹配的场景，如'找出认证中间件的实现'、'找到处理文件上传的代码'。" +
          "需要先用 rag_index 建立索引后才能使用。",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "自然语言搜索查询，描述要查找的代码功能或逻辑",
            },
            topK: {
              type: "number",
              description: "返回结果数量，默认 10",
            },
            fileTypes: {
              type: "array",
              items: { type: "string" },
              description: "限定文件类型（如 ['ts', 'java']），不传则搜索所有已索引文件",
            },
          },
          required: ["query"],
        },
      },
    },
    riskLevel: "safe",
    requiresApproval: false,
    handler: async (
      params: Record<string, unknown>,
      _context: ToolContext,
    ): Promise<ToolResult> => {
      const query = params.query as string;
      const topK = (params.topK as number) || 10;

      if (!query || query.trim().length === 0) {
        return { success: false, output: "", error: "query 参数不能为空" };
      }

      try {
        // G2 修复：把 definition 中声明的 fileTypes 透传给 search（按文件类型过滤），此前第三参恒传 {} 未生效
        const results = await ragService.search(query, topK, {
          fileTypes: (params.fileTypes as string[]) || [],
        });

        if (results.length === 0) {
          return {
            success: true,
            output: "未找到语义匹配的代码。请尝试换一种描述方式，或使用 grep 进行关键词搜索。",
          };
        }

        const lines = results.map((r, i) => {
          const head = `[${i + 1}] ${r.filePath}:${r.startLine}-${r.endLine} (${(r.score * 100).toFixed(1)}%)`;
          return r.content ? `${head}\n${r.content}` : head;
        });

        return {
          success: true,
          output: `找到 ${results.length} 个语义相关结果:\n\n${lines.join("\n\n")}`,
        };
      } catch (err) {
        return {
          success: false,
          output: "",
          error: `语义搜索失败: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    },
  };
}

/**
 * rag_index - 代码索引工具
 *
 * 扫描并索引项目文件，为 rag_search 做准备。
 */
export function createRagIndexTool(ragService: RagService): Tool {
  return {
    definition: {
      type: "function" as const,
      function: {
        name: "rag_index",
        description:
          "索引项目代码文件以支持语义搜索。扫描目录中的代码文件并建立向量索引。" +
          "通常在项目首次使用时执行一次，后续只需对修改过的文件增量更新。",
        parameters: {
          type: "object",
          properties: {
            directory: {
              type: "string",
              description: "要索引的目录路径，默认 '.'（项目根目录）",
            },
          },
          required: [],
        },
      },
    },
    riskLevel: "safe",
    requiresApproval: false,
    handler: async (
      params: Record<string, unknown>,
      context: ToolContext,
    ): Promise<ToolResult> => {
      const directory = (params.directory as string) || ".";
      // #175：索引 = 读取目录内容 **并把它发给远端 embedding 服务**，因此「工作区外只读」
      // 这条默认规则不足以放行它——越界目录必须经用户授权（AI_TOOL_ALLOWED_DIRS 或授权卡），
      // 否则一次 rag_index 就能把 ~/.ssh 之类的内容外送。
      const targetAbs = path.resolve(context.workspacePath, directory);
      const auth = new WorkspaceAuthorizer(context.workspacePath, context.sessionId);
      if (!auth.isAuthorized(targetAbs)) {
        return {
          success: false,
          output: "",
          error:
            `索引目录越界被拒绝：${targetAbs} 不在工作目录或授权目录内。` +
            `索引会把文件内容发送到 embedding 服务，如确需索引请显式授权该目录（AI_TOOL_ALLOWED_DIRS）。`,
        };
      }

      try {
        const stats = await ragService.indexDirectory(directory, {});

        return {
          success: true,
          output: `索引完成: ${stats.files} 个文件, ${stats.chunks} 个代码片段 (${(stats.durationMs / 1000).toFixed(1)}s)`,
        };
      } catch (err) {
        return {
          success: false,
          output: "",
          error: `索引失败: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    },
  };
}
