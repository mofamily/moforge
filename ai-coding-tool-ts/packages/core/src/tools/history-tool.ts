/**
 * 历史对话检索工具（#157）
 *
 * - search_history: 按关键字检索**当前会话的远期历史对话**（近期窗口之外的轮次），
 *   返回匹配的消息轮次（角色 + 时间 + 内容摘要）。
 *
 * 设计动机（用户洞察）：LLM 请求的上下文预算有限（系统提示 + 工具定义 + 近期历史共享窗口），
 * 长会话不可能把全部历史常驻上下文。业界主流做法是「近期全量 + 远期按需检索」——
 * 本工具把「查历史」的能力交给 LLM 自己判断何时需要（与 rag_search 同思想），
 * 避免两种失败模式：历史常驻爆预算 / 完全不带历史导致「失忆」。
 */

import type { Tool } from "../types";
import type { SessionManager } from "../session/session-manager";

/** 单条命中结果的展示截断上限（防止超长消息撑爆工具返回） */
const SNIPPET_LIMIT = 600;

/**
 * 创建历史检索工具。
 *
 * @param sessionManager 会话存储（handler 闭包持有，与 preference-tool 同模式）
 * @returns 工具数组（search_history）
 */
export function createHistoryTool(sessionManager: SessionManager): Tool[] {
  const tool: Tool = {
    definition: {
      type: "function",
      function: {
        name: "search_history",
        description:
          "按关键字检索本会话的远期历史对话（近期窗口之外的轮次），返回匹配的消息（角色/时间/内容摘要）。" +
          "适用场景：用户问「之前我们说的XX」「上次让你做的YY」「你做到哪一步了」、你需要回顾早前讨论过的决策/需求/结论时。" +
          "注意：只检索当前会话；最近几轮已在上下文中，无需重复检索。",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "检索关键字（空格分隔多词，任一命中即返回；建议 2-4 个关键词，如「数据库 设计 表」）",
            },
            limit: {
              type: "number",
              description: "返回条数上限（默认 10，最大 30）",
            },
            role: {
              type: "string",
              enum: ["user", "assistant"],
              description: "可选：限定消息角色（用户提问 / 助手回复）",
            },
          },
          required: ["query"],
        },
      },
    },
    riskLevel: "safe",
    requiresApproval: false,
    handler: async (params: Record<string, unknown>, context) => {
      const query = String(params.query || "").trim();
      if (!query) return { success: false, output: "", error: "query 不能为空" };
      const limit = Math.min(Math.max(Number(params.limit) || 10, 1), 30);
      const role = params.role === "user" || params.role === "assistant" ? params.role : undefined;
      try {
        const hits = sessionManager.searchMessages(context.sessionId, query, limit, role);
        if (!hits.length) {
          return { success: true, output: `未在历史对话中找到与「${query}」匹配的轮次（仅检索本会话）。` };
        }
        const lines = hits.map((h, i) => {
          const content = h.content.length > SNIPPET_LIMIT ? h.content.slice(0, SNIPPET_LIMIT) + " …[截断]" : h.content;
          return `[${i + 1}] ${h.created_at} | ${h.role === "user" ? "用户" : "助手"}\n${content}`;
        });
        return {
          success: true,
          output: `在历史对话中找到 ${hits.length} 条与「${query}」相关的轮次：\n\n${lines.join("\n\n---\n\n")}`,
        };
      } catch (e) {
        return { success: false, output: "", error: e instanceof Error ? e.message : String(e) };
      }
    },
  };
  return [tool];
}
