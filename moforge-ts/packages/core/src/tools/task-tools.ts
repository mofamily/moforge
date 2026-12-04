/**
 * 任务管理工具集
 *
 * 用于跟踪多步骤复杂开发任务的执行力：
 * - task_create: 创建任务清单，返回清单 ID
 * - task_update: 更新清单中任务的状态/描述
 *
 * 任务清单保存在内存（Map）中，便于 Agent 在多次工具调用间共享进度。
 */

import type { Tool } from "../types";

/** 内存中的任务清单存储：清单 ID → 任务项数组 */
const taskStore = new Map<
  string,
  Array<{
    id: string;
    content: string;
    status: string;
    priority: string;
  }>
>();

/**
 * task_create - 创建任务清单（safe）。
 *
 * 为每个任务生成 `{清单ID}_{序号}` 形式的唯一 ID，供 task_update 引用。
 */
export const taskCreateTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "task_create",
      description:
        "创建任务清单，用于跟踪多步骤的复杂开发任务。传入任务列表数组，每个任务包含 content(描述)、status(pending/in_progress/completed/cancelled)、priority(high/medium/low)。返回任务 ID 供后续更新。适合在 Agent 启动复杂多步骤任务时使用，实现执行力跟踪。",
      parameters: {
        type: "object",
        properties: {
          tasks: {
            type: "array",
            description: "任务列表",
            items: {
              type: "object",
              properties: {
                content: { type: "string", description: "任务描述" },
                status: {
                  type: "string",
                  enum: ["pending", "in_progress", "completed", "cancelled"],
                  default: "pending",
                },
                priority: { type: "string", enum: ["high", "medium", "low"], default: "medium" },
              },
              required: ["content"],
            },
          },
          title: { type: "string", description: "任务清单标题" },
        },
        required: ["tasks"],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,

  handler: async (params, _ctx) => {
    const tasks = params.tasks as Array<{ content: string; status: string; priority: string }>;
    const title = (params.title as string) || "任务";
    const id = `task_${Date.now()}`;
    const items = tasks.map((t, i) => ({
      id: `${id}_${i}`,
      content: t.content,
      status: t.status || "pending",
      priority: t.priority || "medium",
    }));
    taskStore.set(id, items);

    let out = `# ${title}\n`;
    for (const t of items) {
      const icon =
        { pending: "[ ]", in_progress: "[~]", completed: "[x]", cancelled: "[-]" }[t.status] ||
        "[ ]";
      out += `${icon} ${t.content} (${t.priority})\n`;
    }
    out += `\nID: ${id}`;
    return { success: true, output: out, metadata: { id, count: items.length } };
  },
};

/**
 * task_update - 更新任务清单状态（safe）。
 *
 * 按任务 ID 就地修改 status/content，并汇总各状态计数与完成进度返回。
 */
export const taskUpdateTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "task_update",
      description:
        "更新任务清单中的任务状态。传入任务清单 ID 和要更新的任务列表(只需 id 和要修改的字段)。通常用于随着开发进展逐步更新任务状态。",
      parameters: {
        type: "object",
        properties: {
          task_id: { type: "string", description: "任务清单 ID (task_create 返回的)" },
          updates: {
            type: "array",
            description: "要更新的任务",
            items: {
              type: "object",
              properties: {
                id: { type: "string", description: "任务 ID" },
                status: {
                  type: "string",
                  enum: ["pending", "in_progress", "completed", "cancelled"],
                },
                content: { type: "string", description: "新描述" },
              },
              required: ["id"],
            },
          },
        },
        required: ["task_id", "updates"],
      },
    },
  },
  riskLevel: "safe",
  requiresApproval: false,

  handler: async (params, _ctx) => {
    const taskId = params.task_id as string;
    const updates = params.updates as Array<{ id: string; status?: string; content?: string }>;
    const items = taskStore.get(taskId);
    if (!items) return { success: false, output: "", error: `任务清单 ${taskId} 未找到` };

    for (const u of updates) {
      const item = items.find((i) => i.id === u.id);
      if (item) {
        if (u.status) item.status = u.status;
        if (u.content) item.content = u.content;
      }
    }

    const counts: Record<string, number> = {
      pending: 0,
      in_progress: 0,
      completed: 0,
      cancelled: 0,
    };
    for (const t of items) counts[t.status] = (counts[t.status] || 0) + 1;

    let out = "";
    for (const t of items) {
      const icon =
        { pending: "[ ]", in_progress: "[~]", completed: "[x]", cancelled: "[-]" }[t.status] ||
        "[ ]";
      out += `${icon} ${t.content}\n`;
    }
    out += `\n进度: ${counts.completed}/${items.length} 完成`;

    return { success: true, output: out, metadata: { ...counts, total: items.length } };
  },
};

/**
 * 创建任务管理工具。
 *
 * @returns 任务工具数组（task_create / task_update）
 */
export function createTaskTools(): Tool[] {
  return [taskCreateTool, taskUpdateTool];
}
