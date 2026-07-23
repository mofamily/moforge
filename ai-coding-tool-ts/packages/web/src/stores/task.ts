import { defineStore } from "pinia";
import { ref, computed } from "vue";
import type { TaskPlanStep, TaskSummary } from "@ai-tool/core";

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

/** 当前待处理的中断（HITL，§4.6）：前端据此在对应步骤节点渲染 InterruptCard */
export interface InterruptView {
  /** 中断 id（回传锚点） */
  interruptId: string;
  /** 锚定的步骤 id（V3 树节点渲染） */
  stepId?: string;
  /** 计划 id */
  planId?: string;
  /** 中断种类（confirm 授权 / choice 选项 / input 自由录入） */
  kind: "confirm" | "choice" | "input";
  /** 标题/提问 */
  title: string;
  /** 补充说明 */
  message?: string;
  /** 选项列表（choice 事件） */
  options?: { id: string; label: string }[];
  /** 选项不足时允许自由录入（场景 C） */
  allowCustom?: boolean;
  /** 密码/密钥输入（前端掩码，不回显明文） */
  mask?: boolean;
  /** 输入框占位提示 */
  placeholder?: string;
  /** 高危影响说明（confirm 事件，§4.8） */
  impact?: string;
  /** 风险等级（confirm 事件） */
  riskLevel?: "safe" | "risky" | "dangerous";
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
  /** 深度思考/推理片段：key 为 'plan'（规划期）或 stepId（步骤期），value 为按到达顺序累积的推理段落（G1，§4.3.5） */
  const thinkings = ref<Record<string, string[]>>({});
  /** 结构化任务总结（G4，§4.1.3）：task_done 事件携带的 TaskSummary */
  const summary = ref<TaskSummary | null>(null);
  /** 权威计划步骤（TaskPlanStep，承载 parentStepId/depth/path，§4.1.1），用于类型化渲染与回放 */
  const planSteps = ref<TaskPlanStep[]>([]);
  /** 当前待处理的中断（HITL，§4.6）——同一时刻仅一个；用户响应后清除 */
  const pendingInterrupt = ref<InterruptView | null>(null);

  const pendingSteps = computed(() => steps.value.filter((s) => s.status === "pending" || s.status === "running"));
  const completedSteps = computed(() => steps.value.filter((s) => s.status === "completed" || s.status === "failed"));
  const progress = computed(() => {
    if (steps.value.length === 0) return 0;
    const done = steps.value.filter((s) => s.status === "completed" || s.status === "failed" || s.status === "skipped").length;
    return done / steps.value.length;
  });
  const runningStep = computed(() => steps.value.find((s) => s.status === "running"));

  /** 新建计划：写入 planId，重置暂停/确认状态（思考/总结/中断由 run 开始时统一清空，避免覆盖先于 task_plan 到达的 thinking(plan)） */
  function setPlan(planId: string) {
    plan.value = { planId, status: "running" };
    paused.value = false;
    pauseReason.value = "";
    pauseMessage.value = "";
    planConfirming.value = false;
  }

  /** 将权威 TaskPlanStep 转为树渲染用的 TaskStepItem 视图模型 */
  function toStepItem(s: TaskPlanStep): TaskStepItem {
    return {
      id: s.id,
      title: s.title,
      description: s.description,
      status: s.status || "pending",
      safety: s.safety,
      complexity: s.complexity,
      dependencies: s.dependencies,
      parentStepId: s.parentStepId ?? undefined,
      depth: s.depth ?? 0,
      path: s.path ?? "",
    };
  }

  /**
   * 设置权威计划步骤（TaskPlanStep），并派生填充 steps（TaskStepItem）供既有步骤树渲染。
   * 取代原先 task_plan 事件中松散的 `as any` 映射（§4.1.1）。
   */
  function setPlanSteps(stepsList: TaskPlanStep[]) {
    planSteps.value = stepsList;
    steps.value = stepsList.map(toStepItem);
  }

  /** 累积一条推理片段：phase='plan' 写入 'plan' 键，phase='step' 写入对应 stepId 键（G1，§4.3.5） */
  function setThinking(phase: "plan" | "step", content: string, stepId?: string) {
    const key = phase === "plan" ? "plan" : (stepId || "step");
    if (!thinkings.value[key]) thinkings.value[key] = [];
    thinkings.value[key].push(content);
  }

  /** 设置结构化任务总结（G4，§4.1.3） */
  function setSummary(s: TaskSummary | null) {
    summary.value = s;
  }

  /** 设置当前待处理中断（HITL，§4.6） */
  function setInterrupt(i: InterruptView) {
    pendingInterrupt.value = i;
  }

  /** 清除当前中断（用户已响应或中断取消/超时） */
  function clearInterrupt() {
    pendingInterrupt.value = null;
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

  /** 仅清空「临时推理/中断」状态（不碰 plan/steps/simpleTaskDone），用于切会话前防止跨会话串状态（H5，§18.6.5） */
  function clearTransient() {
    thinkings.value = {};
    summary.value = null;
    pendingInterrupt.value = null;
    planSteps.value = [];
    steps.value = [];
    paused.value = false;
    pauseReason.value = "";
    pauseMessage.value = "";
    planConfirming.value = false;
  }

  /** 从快照恢复计划（切换会话时调用），planInfo 为 null 表示无计划。
   *  关键修复（H5，§18.6.5）：先 clearTransient() 清除上一会话残留的推理/中断，再填充新会话数据，
   *  避免 A 会话的「深度思考 + 挂起 HITL」泄漏到 B 会话。 */
  function hydratePlan(planInfo: { planId: string; status: string } | null, stepsList: TaskStepItem[] = [], simpleTaskDoneFlag = false) {
    clearTransient();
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
    thinkings.value = {};
    summary.value = null;
    planSteps.value = [];
    pendingInterrupt.value = null;
  }

  return {
    plan, steps, simpleTaskDone, paused, pauseReason, pauseMessage, planConfirming,
    planConfirmStepsCount, planConfirmPendingCount, planConfirmPendingSteps,
    thinkings, summary, planSteps, pendingInterrupt,
    pendingSteps, completedSteps, progress, runningStep,
    setPlan, hydratePlan, clearTransient, setSimpleTaskDone, updateStep, setPause, setDone, setPlanConfirming, resetRunning, clear, mergePlanSteps,
    setPlanSteps, setThinking, setSummary, setInterrupt, clearInterrupt,
  };
});
