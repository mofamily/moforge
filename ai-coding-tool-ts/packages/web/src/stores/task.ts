import { defineStore } from "pinia";
import { ref, computed } from "vue";

/** 单个任务步骤的展示模型（由后端 TaskStateSnapshot 转换而来） */
export interface TaskStepItem {
  /** 步骤唯一标识 */
  id: string;
  /** 步骤标题 */
  title: string;
  /** 步骤描述（可选） */
  description?: string;
  /** 执行状态 */
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  /** 安全等级（可选） */
  safety?: "safe" | "risky" | "dangerous";
  /** 复杂度（可选） */
  complexity?: "simple" | "moderate" | "complex";
  /** 依赖的步骤 id 列表 */
  dependencies?: string[];
  /** 执行详情 */
  detail?: string;
  /** 执行结果 */
  result?: string;
  /** 重试次数 */
  retryCount?: number;
  /** 父步骤 id（用于子任务） */
  parentStepId?: string;
  /** 嵌套深度 */
  depth?: number;
  /** 关联文件路径（可选） */
  path?: string;
}

/** 当前计划的轻量摘要 */
export interface TaskPlanItem {
  /** 计划 id */
  planId: string;
  /** 计划状态（字符串透传后端） */
  status: string;
}

/** 计划确认弹窗所需的数据 */
export interface PlanConfirmData {
  /** 总步骤数 */
  stepsCount: number;
  /** 待确认步骤数 */
  pendingCount: number;
  /** 待确认步骤列表（含原因） */
  pendingSteps: Array<{ index: number; title: string; reason: string }>;
}

/**
 * 任务（计划）Store — 维护当前 Agent 任务的计划与步骤列表、暂停状态、
 * 进度以及计划确认弹窗数据，是任务面板的数据源。
 */
export const useTaskStore = defineStore("task", () => {
  const plan = ref<TaskPlanItem | null>(null);
  const steps = ref<TaskStepItem[]>([]);
  /** 简单任务标记：无 Plan 但已在当前会话完成过一次助手回复时为 true */
  const simpleTaskDone = ref(false);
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

  /** 新建计划：写入 planId 与步骤列表，并重置暂停/确认状态 */
  function setPlan(planId: string, stepsList: TaskStepItem[]) {
    plan.value = { planId, status: "running" };
    steps.value = stepsList;
    paused.value = false;
    pauseReason.value = "";
    pauseMessage.value = "";
    planConfirming.value = false;
  }

  /**
   * 合并更新计划步骤（#113 plan_resplit 用）：按 id 增量合并，
   * 已存在的步骤保留其执行状态（避免覆盖 completed/failed），
   * 仅用新数据补全标题/描述/依赖/嵌套元数据；新增步骤直接追加。
   *
   * @param incoming 后端下发的（部分/全部）步骤列表
   */
  function mergePlanSteps(incoming: TaskStepItem[]) {
    if (!plan.value) {
      // 兜底：若尚未建 plan，用首个步骤的 plan 标记无法获得，则不处理
      return;
    }
    const byId = new Map(steps.value.map((s) => [s.id, s]));
    for (const inc of incoming) {
      const existing = byId.get(inc.id);
      if (existing) {
        // 保留执行状态，仅补全结构信息
        existing.title = inc.title;
        existing.description = inc.description ?? existing.description;
        existing.dependencies = inc.dependencies ?? existing.dependencies;
        existing.parentStepId = inc.parentStepId ?? existing.parentStepId;
        existing.depth = inc.depth ?? existing.depth;
        existing.path = inc.path ?? existing.path;
        existing.safety = inc.safety ?? existing.safety;
        existing.complexity = inc.complexity ?? existing.complexity;
      } else {
        byId.set(inc.id, { ...inc });
      }
    }
    steps.value = Array.from(byId.values());
  }

  /** 从快照恢复计划（切换会话时调用），planInfo 为 null 表示无计划 */
  function hydratePlan(planInfo: { planId: string; status: string } | null, stepsList: TaskStepItem[] = [], simpleTaskDoneFlag = false) {
    plan.value = planInfo ? { planId: planInfo.planId, status: planInfo.status } : null;
    steps.value = stepsList;
    simpleTaskDone.value = simpleTaskDoneFlag;
    paused.value = false;
    pauseReason.value = "";
    pauseMessage.value = "";
    planConfirming.value = false;
  }

  /** 标记/清除简单任务完成态（无 Plan 但已完成一次助手回复时由 task_simple 事件触发） */
  function setSimpleTaskDone(v: boolean) {
    simpleTaskDone.value = v;
  }

  /** 按 id 更新某步骤的状态/详情/结果/重试次数 */
  function updateStep(stepId: string, status: string, detail?: string, result?: string, retryCount?: number) {
    const s = steps.value.find((x) => x.id === stepId);
    if (s) {
      s.status = status as TaskStepItem["status"];
      if (detail != null) s.detail = detail;
      if (result != null) s.result = result;
      if (retryCount != null) s.retryCount = retryCount;
    }
  }

  /** 暂停任务，记录暂停原因与提示信息 */
  function setPause(reason: string, message: string) {
    paused.value = true;
    pauseReason.value = reason;
    pauseMessage.value = message;
  }

  /** 标记计划完成并解除暂停/确认态 */
  function setDone() {
    if (plan.value) plan.value.status = "completed";
    paused.value = false;
    planConfirming.value = false;
  }

  /** 进入/退出计划确认态，并可选写入确认弹窗数据 */
  function setPlanConfirming(confirming = true, confirmData?: PlanConfirmData) {
    planConfirming.value = confirming;
    if (confirmData) {
      planConfirmStepsCount.value = confirmData.stepsCount;
      planConfirmPendingCount.value = confirmData.pendingCount;
      planConfirmPendingSteps.value = confirmData.pendingSteps;
    }
  }

  /** 将仍处于 running 的步骤回退为 pending（恢复执行前调用） */
  function resetRunning() {
    for (const s of steps.value) {
      if (s.status === "running") s.status = "pending";
    }
  }

  /** 清空计划与所有步骤及相关临时状态 */
  function clear() {
    plan.value = null;
    steps.value = [];
    simpleTaskDone.value = false;
    paused.value = false;
    pauseReason.value = "";
    pauseMessage.value = "";
    planConfirming.value = false;
  }

  return {
    plan, steps, simpleTaskDone, paused, pauseReason, pauseMessage, planConfirming,
    planConfirmStepsCount, planConfirmPendingCount, planConfirmPendingSteps,
    pendingSteps, completedSteps, progress, runningStep,
    setPlan, hydratePlan, setSimpleTaskDone, updateStep, setPause, setDone, setPlanConfirming, resetRunning, clear, mergePlanSteps,
  };
});
