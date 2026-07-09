import { defineStore } from "pinia";
import { ref, computed } from "vue";

export interface TaskMeta {
  id: string;
  name: string;
  status: "draft" | "active" | "completed" | "archived";
  groupId?: string;
  pinned: boolean;
  sessionId: string;
  createdAt: number;
  updatedAt: number;
}

export const useTaskMetaStore = defineStore("taskMeta", () => {
  const tasks = ref<TaskMeta[]>([]);

  const activeTasks = computed(() =>
    tasks.value.filter((t) => t.status === "active" && !t.archived)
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

  function createTask(name: string, sessionId: string): TaskMeta {
    const task: TaskMeta = {
      id: crypto.randomUUID(),
      name,
      status: "active",
      pinned: false,
      sessionId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    tasks.value.push(task);
    return task;
  }

  function renameTask(id: string, name: string) {
    const t = tasks.value.find((x) => x.id === id);
    if (t) {
      t.name = name;
      t.updatedAt = Date.now();
    }
  }

  function pinTask(id: string) {
    const t = tasks.value.find((x) => x.id === id);
    if (t) {
      t.pinned = !t.pinned;
      t.updatedAt = Date.now();
    }
  }

  function groupTask(id: string, groupId: string) {
    const t = tasks.value.find((x) => x.id === id);
    if (t) {
      t.groupId = groupId;
      t.updatedAt = Date.now();
    }
  }

  function archiveTask(id: string) {
    const t = tasks.value.find((x) => x.id === id);
    if (t) {
      t.status = "archived";
      t.updatedAt = Date.now();
    }
  }

  function deleteTask(id: string) {
    tasks.value = tasks.value.filter((x) => x.id !== id);
  }

  function getTask(id: string): TaskMeta | undefined {
    return tasks.value.find((x) => x.id === id);
  }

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
  };
});
