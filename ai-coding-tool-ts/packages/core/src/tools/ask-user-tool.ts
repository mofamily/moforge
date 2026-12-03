/**
 * 用户交互工具（#33）
 *
 * - ask_user: 让 Agent 在执行过程中**主动向用户提问**（选项 / 自由录入），
 *   用于「模型无法拍板、必须由用户决定」的场景（技术选型、方案取舍、只有用户知道的路径/环境/偏好）。
 *
 * ⚠️ 实现说明：本工具的 `handler` 是**占位**——真正的交互由 AgentLoop 在执行工具前**拦截**：
 * emit `interrupt`（kind = 有 options 则 choice，否则 input）→ awaitInterrupt → 把用户回答作为该工具的
 * 结果回灌给 LLM（见 `agent-loop.ts` 的 `handleAskUser`）。之所以不在 handler 里做，是因为工具 handler
 * 拿不到事件流，无法 yield interrupt；这也是「用户结果录入」此前只有 UI、没有触发者的原因。
 */

import type { Tool } from "../types";

/**
 * ask_user - 向用户提问并等待回答（safe）。
 *
 * 参数：
 * - question：问题文本（必填）
 * - options：可选项（可选；提供则用户点选，不提供则自由录入）
 * - allowCustom：提供选项时是否允许自由录入（默认 true）
 * - inputType：`text`（默认）| `password`（自由录入时以密码框呈现）
 */
export const askUserTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "ask_user",
      description:
        "在执行过程中向用户提问，等待其回答后再继续。适用场景：需要用户拍板的决策（技术选型/方案取舍）、只有用户才掌握的信息（真实路径/运行环境/偏好）、需要用户确认的关键前提。不要用它询问可通过读文件/搜索自行查证的事，也不要用它替代普通的最终回答。",
      parameters: {
        type: "object",
        properties: {
          question: {
            type: "string",
            description: "单题模式的问题文本（不传 questions 时生效，退化为批量长度 1）",
          },
          questions: {
            type: "array",
            description: "批量问题列表；提供则进入多题向导（1/N 翻页，F1），否则退化为单题",
            items: {
              type: "object",
              properties: {
                question: { type: "string", description: "该道题的文本" },
                options: {
                  type: "array",
                  items: { type: "string" },
                  description: "可选项；提供则该题以按钮形式让用户点选",
                },
                multiple: { type: "boolean", description: "该题是否允许多选（可勾选多个、可取消其中任一项）；默认 false 为单选" },
                allowCustom: { type: "boolean", description: "提供选项时是否允许「其他」自由录入（默认 true）" },
                inputType: { type: "string", enum: ["text", "password"], description: "自由录入形态：text 或 password" },
                supplement: { type: "boolean", description: "标记为「补充信息（可选）」题" },
              },
              required: ["question"],
            },
          },
          multiple: {
            type: "boolean",
            description: "退化单题时是否允许多选选项（默认 false 单选）",
          },
          allowCustom: {
            type: "boolean",
            description: "退化单题时是否允许自由录入（默认允许）",
          },
          inputType: {
            type: "string",
            description: "退化单题时自由录入的呈现类型：text（默认）或 password",
          },
          supplement: {
            type: "boolean",
            description: "是否自动在末尾追加一道「补充信息（可选）」题（默认 true）",
          },
        },
        required: [],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,
  // 占位实现：真实交互由 AgentLoop 拦截（见文件头说明），此处不会被正常调用。
  handler: async () => ({
    success: false,
    output: "",
    error: "ask_user 必须由 AgentLoop 的交互拦截处理（不应直接执行）",
  }),
};

/**
 * 创建用户交互工具。
 *
 * @returns 工具数组（ask_user）
 */
export function createAskUserTools(): Tool[] {
  return [askUserTool];
}
