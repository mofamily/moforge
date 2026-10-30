/**
 * TaskMeta。
 *
 * 导出符号：TaskMeta, useTaskMetaStore。
 */
import { defineStore } from "pinia";
import { ref, computed } from "vue";

/** 任务（用于侧边栏组织的用户自定义任务项）的元信息 */
export interface TaskMeta {
  /** 任务唯一标识 */
  id: string;
  /** 任务名称 */
  name: string;
  /** 任务备注 / 描述（V3 新增，可选） */
  description?: string;
  /** 任务状态 */
  status: "draft" | "active" | "completed" | "archived";
  /** 所属分组 id（可选，用于归类） */
  groupId?: string;
  /** 是否置顶 */
  pinned: boolean;
  /** 关联会话 id */
  sessionId: string;
  /** 创建时间戳 */
  createdAt: number;
  /** 最近更新时间戳 */
  updatedAt: number;
}

/**
 * 任务元信息 Store — 维护用户侧的任务列表（与 Agent 执行计划解耦），
 * 支持创建、重命名、置顶、分组、归档、删除，并按状态派生列表。
 */
export const useTaskMetaStore = defineStore("taskMeta", () => {
  const tasks = ref<TaskMeta[]>([]);

  const activeTasks = computed(() =>
    tasks.value.filter((t) => t.status === "active")
  );
  const draftTasks = computed(() =>
    tasks.value.filter((t) => t.status === "draft")
  );
  const completedTasks = computed(() =>
    tasks.value.filter((t) => t.status === "completed")
  );
  const pinnedTasks = computed(() =>
    tasks.value.filter((t) => t.pinned)
  );

  /** 新建一个 active 状态任务并加入列表，返回新建对象 */
  function createTask(name: string, sessionId: string, description?: string): TaskMeta {
    const task: TaskMeta = {
      id: crypto.randomUUID(),
      name,
      description: description || "",
      status: "active",
      pinned: false,
      sessionId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    tasks.value.push(task);
    return task;
  }

  /** 重命名任务 */
  function renameTask(id: string, name: string) {
    const t = tasks.value.find((x) => x.id === id);
    if (t) {
      t.name = name;
      t.updatedAt = Date.now();
    }
  }

  /** 切换任务置顶状态 */
  function pinTask(id: string) {
    const t = tasks.value.find((x) => x.id === id);
    if (t) {
      t.pinned = !t.pinned;
      t.updatedAt = Date.now();
    }
  }

  /** 将任务归入指定分组 */
  function groupTask(id: string, groupId: string) {
    const t = tasks.value.find((x) => x.id === id);
    if (t) {
      t.groupId = groupId;
      t.updatedAt = Date.now();
    }
  }

  /** 归档任务（移出活跃列表） */
  function archiveTask(id: string) {
    const t = tasks.value.find((x) => x.id === id);
    if (t) {
      t.status = "archived";
      t.updatedAt = Date.now();
    }
  }

  /** 从列表移除任务 */
  function deleteTask(id: string) {
    tasks.value = tasks.value.filter((x) => x.id !== id);
  }

  /** 按 id 查询单个任务 */
  function getTask(id: string): TaskMeta | undefined {
    return tasks.value.find((x) => x.id === id);
  }

  /**
   * 局部更新任务字段（V3 新增）：名称、备注、状态、置顶、分组、关联会话等。
   * 仅更新传入的字段，并刷新 updatedAt。
   */
  function updateTask(id: string, partial: Partial<Omit<TaskMeta, "id" | "createdAt">>): void {
    const t = tasks.value.find((x) => x.id === id);
    if (t) {
      Object.assign(t, partial);
      t.updatedAt = Date.now();
    }
  }

  /**
   * 清理无效任务（V3 新增 / D3）：移除 sessionId 为空或不在有效会话列表中的任务，
   * 避免刷新后残留无法定位的“幽灵任务”。validSessionIds 为当前真实存在的会话 id 集合。
   */
  function cleanupInvalidTasks(validSessionIds: string[]): number {
    const before = tasks.value.length;
    const valid = new Set(validSessionIds);
    tasks.value = tasks.value.filter(
      (t) => !!t.sessionId && valid.has(t.sessionId)
    );
    return before - tasks.value.length;
  }

  /** 将任务关联到某个会话 */
  function setSessionId(taskId: string, sessionId: string): void {
    const t = tasks.value.find((x) => x.id === taskId);
    if (t) {
      t.sessionId = sessionId;
      t.updatedAt = Date.now();
    }
  }

  return {
    tasks,
    activeTasks,
    draftTasks,
    completedTasks,
    pinnedTasks,
    createTask,
    renameTask,
    pinTask,
    groupTask,
    archiveTask,
    deleteTask,
    getTask,
    setSessionId,
    updateTask,
    cleanupInvalidTasks,
  };
});
