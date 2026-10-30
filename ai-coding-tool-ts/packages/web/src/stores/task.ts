/**
 * Task。
 *
 * 导出符号：useTaskStore。
 */
import { defineStore } from "pinia";

import { ref, computed } from "vue";

import type { TaskPlanStep, TaskSummary } from "@ai-tool/core";

import type { TaskStepItem, TaskPlanItem, InterruptView, PlanConfirmData } from "../types/task";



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



  /** #167：规划期间的流式步骤预览（模型每生成完一个顶层步骤就追加，正式计划到达后清空） */

  const planPreview = ref<Array<{ index: number; description: string; expectedOutcome?: string }>>([]);

  /** 当前待处理的中断（HITL，§4.6）——同一时刻仅一个；用户响应后清除 */

  const pendingInterrupt = ref<InterruptView | null>(null);

  /** §6.3/§6.10:文件改动列表（file_changed 事件累积，按 path 去重保留最新），供 Inline Diff 逐条 accept/reject */

  const fileDiffs = ref<Array<{

    path: string; operation: 'create' | 'modify' | 'delete';

    oldContent: string; newContent: string; diff: string; additions: number; deletions: number;

    accepted?: boolean[];

  }>>([]);

  /** §10.7 成本透明:累计 token 与估算成本（cost_update 事件累积）；#58:tokensSource 标注 token 口径 */

  const cost = ref<{

    inputTokens: number;

    outputTokens: number;

    estimatedCostUsd: number;

    tokensSource?: "measured" | "mixed" | "estimated";

  } | null>(null);

  /** §10.7 停滞告警:当前停滞提示文案（stuck_warning 事件），null 表示无 */

  const stuckWarning = ref<string | null>(null);

  /** §4.1 多任务支持：登记所有"任务脏气泡"的 message id（每条任务响应一个），

   *  供 ChatPanelV3 按 id 精确隐藏（而非按内容 find），使多任务连续会话时历史任务的脏气泡也持续隐藏。 */

  const taskMessageIds = ref<Set<string>>(new Set());

  /** 最新活动任务的脏气泡 id（用于最终总结回退取 SUMMARY 尾部） */

  const activeTaskMessageId = ref<string | null>(null);

  /** Issue C：逐轮结果汇总容器，key=助手消息 id，value=该轮结构化 TaskSummary。

   *  取代全局单值 summary，使「每个完整回合末尾各一张独立汇总卡」成立（多轮互不覆盖）。 */

  const roundSummaries = ref<Map<string, TaskSummary>>(new Map());



  /** §10.6 快捷键信号:递增计数触发 TaskCard 相应动作（解耦全局快捷键与卡片本地状态）。

   *  collapse=Ctrl+. 折叠/展开任务卡；pin=Ctrl+Enter 标注思考；replay=Ctrl+R 打开重放。 */

  const sigCollapse = ref(0);

  const sigPin = ref(0);

  const sigReplay = ref(0);

/**
 * 自增折叠信号计数，触发任务卡 watch 折叠/展开（快捷键 Ctrl+.）。
 */
  function bumpCollapse() { sigCollapse.value++; }

/**
 * 自增标注信号计数，触发规划期思考标注沉淀（快捷键 Ctrl+Enter）。
 */
  function bumpPin() { sigPin.value++; }

/**
 * 自增重放信号计数，触发一键重放（快捷键 Ctrl+R）。
 */
  function bumpReplay() { sigReplay.value++; }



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

    // #167：正式计划已到达，预览使命完成（避免与权威步骤清单重复）

    planPreview.value = [];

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

    // #167：与权威步骤同步落地，预览即刻让位

    planPreview.value = [];

  }



  /** #167：写入规划中的步骤预览（plan_preview 事件，整体替换，非累加） */

  function setPlanPreview(list: Array<{ index: number; description: string; expectedOutcome?: string }>) {

    planPreview.value = Array.isArray(list) ? list : [];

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



  /** Issue C：把某一轮的汇总写入逐轮容器（按助手消息 id 归档，多轮互不覆盖）；

   *  同时镜像到全局 summary（供 TaskPanel 任务详情面板展示最近一轮，避免回归）。 */

  function setRoundSummary(msgId: string, s: TaskSummary) {

    const next = new Map(roundSummaries.value);

    next.set(msgId, s);

    roundSummaries.value = next;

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



  /** §6.3/§6.10:累积一条文件改动（按 path 去重，保留最新） */

  function addFileDiff(d: {

    path: string; operation: 'create' | 'modify' | 'delete';

    oldContent: string; newContent: string; diff: string; additions: number; deletions: number;

  }) {

    const existing = fileDiffs.value.findIndex((f) => f.path === d.path);

    if (existing >= 0) fileDiffs.value[existing] = { ...d };

    else fileDiffs.value.push({ ...d });

  }



  /** 登记一条任务响应的脏气泡 id（首个 task_step 事件或 resume 续接时调用，幂等）。

   *  用于 ChatPanelV3 按 id 精确隐藏任务脏气泡，支持同会话多任务：历史任务的脏气泡 id 也保留在集合里持续隐藏。 */

  function markTaskMessage(id: string) {

    taskMessageIds.value.add(id);

    activeTaskMessageId.value = id;

  }



  /** §10.7:更新成本累计（取最新一次 cost_update 即可，后端已累计） */

  function setCost(c: {

    inputTokens: number;

    outputTokens: number;

    estimatedCostUsd: number;

    tokensSource?: "measured" | "mixed" | "estimated";

  }) {

    cost.value = c;

  }



  /** §10.7:设置/清除停滞告警 */

  function setStuckWarning(msg: string | null) {

    stuckWarning.value = msg;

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

    roundSummaries.value = new Map();

    pendingInterrupt.value = null;

    planSteps.value = [];

    planPreview.value = [];

    steps.value = [];

    paused.value = false;

    pauseReason.value = "";

    pauseMessage.value = "";

    planConfirming.value = false;

    fileDiffs.value = [];

    cost.value = null;

    stuckWarning.value = null;

    taskMessageIds.value = new Set();

    activeTaskMessageId.value = null;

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

    // 隐藏问题 2：roundSummaries 是按「助手消息 id」归档的逐轮汇总，属会话级数据，

    // 不应随任务态清理而被清空（否则计划取消会连带抹掉之前所有轮次的汇总卡）。

    // 仅在切换会话（clearTransient）时随对话整体清空。单轮清理用 clearRoundSummary。

    planSteps.value = [];

    planPreview.value = [];

    pendingInterrupt.value = null;

    fileDiffs.value = [];

    cost.value = null;

    stuckWarning.value = null;

    taskMessageIds.value = new Set();

    activeTaskMessageId.value = null;

  }



  /** 隐藏问题 2：仅清除某一轮（按助手消息 id）的逐轮汇总，不影响其他轮次 */

  function clearRoundSummary(msgId: string) {

    if (!roundSummaries.value.has(msgId)) return;

    const next = new Map(roundSummaries.value);

    next.delete(msgId);

    roundSummaries.value = next;

  }

  /**
   * #105：轮末总结流式增量落地——把 core 边生成边下发的 overview 片段追加到对应逐轮汇总卡。
   * 打字机效果：每次收到增量就追加到 overview 末尾；最终 round_summary（结构化）到达后才被覆盖为完整卡片。
   * 若增量先于 pending 骨架到达（弱网下常见），则先建一个 pending 占位，让卡片立即出现并逐字增长。
   */
  function appendRoundSummaryDelta(msgId: string, delta: string) {
    if (!delta) return;
    const current = roundSummaries.value.get(msgId);
    const next = new Map(roundSummaries.value);
    if (current) {
      const updated: TaskSummary = { ...current, overview: (current.overview || "") + delta, pending: true } as TaskSummary;
      next.set(msgId, updated);
    } else {
      const pending: TaskSummary = {
        overview: delta,
        stats: { total: 0, done: 0, failed: 0, skipped: 0 },
        sections: [],
        pending: true,
      } as TaskSummary;
      next.set(msgId, pending);
    }
    roundSummaries.value = next;
    summary.value = next.get(msgId) ?? summary.value;
  }



  return {

    plan, steps, simpleTaskDone, paused, pauseReason, pauseMessage, planConfirming,

    planConfirmStepsCount, planConfirmPendingCount, planConfirmPendingSteps,

    thinkings, summary, roundSummaries, planSteps, planPreview, pendingInterrupt, fileDiffs, cost, stuckWarning,

    taskMessageIds, activeTaskMessageId,

    sigCollapse, sigPin, sigReplay,

    pendingSteps, completedSteps, progress, runningStep,

    setPlan, hydratePlan, clearTransient, setSimpleTaskDone, updateStep, setPause, setDone, setPlanConfirming, resetRunning, clear, mergePlanSteps,

    setPlanSteps, setPlanPreview, setThinking, setSummary, setRoundSummary, clearRoundSummary, appendRoundSummaryDelta, setInterrupt, clearInterrupt, markTaskMessage,

    addFileDiff, setCost, setStuckWarning,

    bumpCollapse, bumpPin, bumpReplay,

  };

});

