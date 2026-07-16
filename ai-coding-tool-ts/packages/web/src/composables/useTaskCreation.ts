/**
 * useTaskCreation —— V3 任务创建辅助（D17 / FR 任务创建）。
 *
 * 把「新建任务」与「新建/复用会话」原子化组合：先创建会话（便于任务与对话天然绑定），
 * 再创建对应的任务元信息（带可选备注），返回二者 id 供上层联动（如切换会话、选中任务）。
 *
 * 选择组合而非在 taskMeta 内直接依赖 session store，避免 store 间循环引用。
 */
import { useTaskMetaStore } from "../stores/taskMeta";
import { useSessionStore } from "../stores/session";
import { useSettingsStore } from "../stores/settings";

export interface CreateTaskOptions {
  /** 任务 / 会话名称 */
  name: string;
  /** 任务备注（可选） */
  description?: string;
  /** 绑定的工作目录（可选，留空则用当前目录） */
  projectPath?: string;
}

export interface CreateTaskResult {
  /** 新建任务 id */
  taskId: string;
  /** 新建会话 id */
  sessionId: string;
}

/**
 * 创建「任务 + 会话」组合。先建会话（携带当前模型），再建任务并关联到该会话。
 *
 * @returns 任务与会话的 id 组合
 */
export async function createTaskWithSession(opts: CreateTaskOptions): Promise<CreateTaskResult> {
  const settingsStore = useSettingsStore();
  const sessionStore = useSessionStore();
  const taskMetaStore = useTaskMetaStore();

  const provider = settingsStore.activeProvider;
  const session = await sessionStore.createSession(
    opts.name,
    opts.projectPath || "",
    provider?.model || "unknown"
  );

  const task = taskMetaStore.createTask(opts.name, session.id, opts.description || "");
  return { taskId: task.id, sessionId: session.id };
}
