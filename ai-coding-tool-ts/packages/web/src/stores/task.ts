import { defineStore } from "pinia";
import { ref, computed } from "vue";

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
  retryCount?: number;
  parentStepId?: string;
  depth?: number;
  path?: string;
}

export interface TaskPlanItem {
  planId: string;
  status: string;
}

export interface PlanConfirmData {
  stepsCount: number;
  pendingCount: number;
  pendingSteps: Array<{ index: number; title: string; reason: string }>;
}

export const useTaskStore = defineStore("task", () => {
  const plan = ref<TaskPlanItem | null>(null);
  const steps = ref<TaskStepItem[]>([]);
  const paused = ref(false);
  const pauseReason = ref("");
  const pauseMessage = ref("");
  const planConfirming = ref(false);
  const planConfirmStepsCount = ref(0);
  const planConfirmPendingCount = ref(0);
  const planConfirmPendingSteps = ref<Array<{ index: number; title: string; reason: string }>>([]);

  const pendingSteps = computed(() => steps.value.filter((s) => s.status === "pending" || s.status === "running"));
  const completedSteps = computed(() => steps.value.filter((s) => s.status === "completed" || s.status === "failed"));
  const progress = computed(() => {
    if (steps.value.length === 0) return 0;
    const done = steps.value.filter((s) => s.status === "completed" || s.status === "failed" || s.status === "skipped").length;
    return done / steps.value.length;
  });
  const runningStep = computed(() => steps.value.find((s) => s.status === "running"));

  function setPlan(planId: string, stepsList: TaskStepItem[]) {
    plan.value = { planId, status: "running" };
    steps.value = stepsList;
    paused.value = false;
    pauseReason.value = "";
    pauseMessage.value = "";
    planConfirming.value = false;
  }

  function hydratePlan(planInfo: { planId: string; status: string } | null, stepsList: TaskStepItem[] = []) {
    plan.value = planInfo ? { planId: planInfo.planId, status: planInfo.status } : null;
    steps.value = stepsList;
    paused.value = false;
    pauseReason.value = "";
    pauseMessage.value = "";
    planConfirming.value = false;
  }

  function updateStep(stepId: string, status: string, detail?: string, result?: string, retryCount?: number) {
    const s = steps.value.find((x) => x.id === stepId);
    if (s) {
      s.status = status as TaskStepItem["status"];
      if (detail != null) s.detail = detail;
      if (result != null) s.result = result;
      if (retryCount != null) s.retryCount = retryCount;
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
    planConfirming.value = false;
  }

  function setPlanConfirming(confirming = true, confirmData?: PlanConfirmData) {
    planConfirming.value = confirming;
    if (confirmData) {
      planConfirmStepsCount.value = confirmData.stepsCount;
      planConfirmPendingCount.value = confirmData.pendingCount;
      planConfirmPendingSteps.value = confirmData.pendingSteps;
    }
  }

  function resetRunning() {
    for (const s of steps.value) {
      if (s.status === "running") s.status = "pending";
    }
  }

  function clear() {
    plan.value = null;
    steps.value = [];
    paused.value = false;
    pauseReason.value = "";
    pauseMessage.value = "";
    planConfirming.value = false;
  }

  return {
    plan, steps, paused, pauseReason, pauseMessage, planConfirming,
    planConfirmStepsCount, planConfirmPendingCount, planConfirmPendingSteps,
    pendingSteps, completedSteps, progress, runningStep,
    setPlan, hydratePlan, updateStep, setPause, setDone, setPlanConfirming, resetRunning, clear,
  };
});
