import { defineStore } from "pinia";
import { ref, computed } from "vue";

/** TaskStepItem — 任务计划中的单一步骤及其执行状态。 */
export interface TaskStepItem {
  id: string;
  title: string;
  description?: string;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  safety?: "safe" | "risky" | "dangerous";
  complexity?: "simple" | "moderate" | "complex";
  dependencies?: string[];
  detail?: string;
  result?: string;
}

/** TaskPlanItem — 任务计划的整体元信息（标识与运行态）。 */
export interface TaskPlanItem {
  planId: string;
  status: string;
}

/** 负责：维护任务计划、步骤进度、暂停状态与完成进度。 */
export const useTaskStore = defineStore("task", () => {
  const plan = ref<TaskPlanItem | null>(null);
  const steps = ref<TaskStepItem[]>([]);
  const paused = ref(false);
  const pauseReason = ref("");
  const pauseMessage = ref("");

  const progress = computed(() => {
    if (steps.value.length === 0) return 0;
    const done = steps.value.filter((s) => s.status === "completed" || s.status === "failed" || s.status === "skipped").length;
    return done / steps.value.length;
  });

  function setPlan(planId: string, stepsList: TaskStepItem[]) {
    plan.value = { planId, status: "running" };
    steps.value = stepsList;
    paused.value = false;
    pauseReason.value = "";
    pauseMessage.value = "";
  }

  function updateStep(stepId: string, status: string, detail?: string, result?: string) {
    const s = steps.value.find((x) => x.id === stepId);
    if (s) {
      s.status = status as TaskStepItem["status"];
      if (detail != null) s.detail = detail;
      if (result != null) s.result = result;
    }
  }

  function setPause(reason: string, message: string) {
    paused.value = true;
    pauseReason.value = reason;
    pauseMessage.value = message;
  }

  function setDone() {
    if (plan.value) plan.value.status = "completed";
    paused.value = false;
  }

  function clear() {
    plan.value = null;
    steps.value = [];
    paused.value = false;
    pauseReason.value = "";
    pauseMessage.value = "";
  }

  return { plan, steps, paused, pauseReason, pauseMessage, progress, setPlan, updateStep, setPause, setDone, clear };
});
