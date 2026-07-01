import { defineStore } from "pinia";
import { ref, computed } from "vue";

export interface TaskStepItem {
  id: string;
  title: string;
  status: "pending" | "running" | "completed" | "failed";
  detail?: string;
  result?: string;
}

export const useTaskStore = defineStore("task", () => {
  const steps = ref<TaskStepItem[]>([]);

  const pendingSteps = computed(() => steps.value.filter((s) => s.status === "pending" || s.status === "running"));
  const completedSteps = computed(() => steps.value.filter((s) => s.status === "completed" || s.status === "failed"));

  function setSteps(list: TaskStepItem[]) {
    steps.value = list;
  }

  function updateStep(stepId: string, status: string, detail?: string, result?: string) {
    const s = steps.value.find((x) => x.id === stepId);
    if (s) {
      s.status = status as TaskStepItem["status"];
      if (detail != null) s.detail = detail;
      if (result != null) s.result = result;
    }
  }

  function markAllCompleted() {
    for (const s of steps.value) {
      if (s.status === "pending" || s.status === "running") {
        s.status = "completed";
      }
    }
  }

  function clear() {
    steps.value = [];
  }

  return { steps, pendingSteps, completedSteps, setSteps, updateStep, markAllCompleted, clear };
});
