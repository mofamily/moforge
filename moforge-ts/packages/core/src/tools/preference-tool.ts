/**
 * 用户偏好 / 记忆 pin 工具（P4：一致性与记忆）
 *
 * 让 Agent 能够：
 *  - 把用户「明确表达」的持久偏好沉淀到数据库（set/get/list），例如「不要自动 git push」「默认 TypeScript」；
 *  - 把某条被用户标记为「好思考」的记忆置顶/取消置顶（pin_thought / unpin_thought），实现记忆 pin（常驻上下文）。
 *
 * 偏好与记忆均经 SessionManager 持久化（user_preferences 表 / good_thoughts.pinned 列），跨会话保留。
 */

import type { Tool, ToolContext, ToolResult } from "../types";
import type { SessionManager } from "../session/session-manager";

/**
 * 工厂：闭包持有 SessionManager 实例，供工具读写偏好与记忆。
 */
export function createPreferenceTool(sessionManager: SessionManager): Tool {
  return {
    definition: {
      type: "function",
      function: {
        name: "user_preference",
        description:
          "管理用户的长期偏好（偏好沉淀）与记忆置顶（记忆 pin）。\n" +
          "- 当用户明确表达一个应被长期记住的偏好（如「不要自动 git push」「用 TypeScript 写」）时，调用 set 写入；\n" +
          "- 当用户问起偏好、或你想参考历史约定时，调用 get/list 读取；\n" +
          "- 当用户标记某条好思考值得长期保留时，调用 pin_thought 置顶，unpin_thought 取消。",
        parameters: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["set", "get", "list", "pin_thought", "unpin_thought"],
              description: "操作类型",
            },
            key: { type: "string", description: "偏好键（set/get 时使用，如 no_git_push / language）" },
            value: { type: "string", description: "偏好值（set 时使用）" },
            category: { type: "string", description: "偏好分类（可选，默认 general）" },
            thoughtId: { type: "string", description: "要 pin/unpin 的好思考 id（pin_thought/unpin_thought 时使用）" },
          },
          required: ["action"],
        },
      },
    },
    riskLevel: "safe",
    requiresApproval: false,

    handler: async (params: Record<string, unknown>, _context: ToolContext): Promise<ToolResult> => {
      const action = params.action as string;
      try {
        switch (action) {
          case "set": {
            const key = params.key as string;
            if (!key) return { success: false, output: "", error: "set 操作需要 key" };
            const value = (params.value as string) ?? "";
            const category = (params.category as string) || "general";
            sessionManager.setUserPreference(key, value, category);
            return { success: true, output: `已保存偏好 ${key} = ${value || "(空)"}` };
          }
          case "get": {
            const key = params.key as string;
            if (!key) return { success: false, output: "", error: "get 操作需要 key" };
            const v = sessionManager.getUserPreference(key);
            return v === undefined
              ? { success: true, output: `(未找到偏好: ${key})` }
              : { success: true, output: `${key} = ${v}` };
          }
          case "list": {
            const prefs = sessionManager.getUserPreferences();
            return {
              success: true,
              output: prefs.length
                ? prefs.map((p) => `[${p.category}] ${p.key} = ${p.value}`).join("\n")
                : "(暂无已保存的用户偏好)",
            };
          }
          case "pin_thought": {
            const id = params.thoughtId as string;
            if (!id) return { success: false, output: "", error: "pin_thought 需要 thoughtId" };
            sessionManager.setThoughtPinned(id, true);
            return { success: true, output: `已置顶记忆 ${id}（将常驻上下文）` };
          }
          case "unpin_thought": {
            const id = params.thoughtId as string;
            if (!id) return { success: false, output: "", error: "unpin_thought 需要 thoughtId" };
            sessionManager.setThoughtPinned(id, false);
            return { success: true, output: `已取消置顶记忆 ${id}` };
          }
          default:
            return { success: false, output: "", error: `未知 action: ${action}` };
        }
      } catch (e) {
        return {
          success: false,
          output: "",
          error: `偏好工具执行失败: ${e instanceof Error ? e.message : String(e)}`,
        };
      }
    },
  };
}
