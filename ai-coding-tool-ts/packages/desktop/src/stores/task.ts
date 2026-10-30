/**
 * Task。
 *
 * 导出符号：useTaskStore。
 */
import { defineStore } from "pinia";


import { ref, computed } from "vue";





/** TaskStepItem — 任务计划中的单一步骤及其执行状态。 */


import type { TaskStepItem, TaskPlanItem } from "./task-types";

export type { TaskStepItem, TaskPlanItem } from "./task-types";




/** TaskPlanItem — 任务计划的整体元信息（标识与运行态）。 */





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





/**
 * 设置当前计划（planId + 步骤列表），初始化任务面板状态。
 * @param planId 计划 ID
 * @param stepsList 步骤列表
 */
  function setPlan(planId: string, stepsList: TaskStepItem[]) {


    plan.value = { planId, status: "running" };


    steps.value = stepsList;


    paused.value = false;


    pauseReason.value = "";


    pauseMessage.value = "";


  }





/**
 * 更新某步骤的状态/详情/结果（运行时进度回写）。
 * @param stepId 步骤 ID
 * @param status 新状态
 * @param detail 详情
 * @param result 结果
 */
  function updateStep(stepId: string, status: string, detail?: string, result?: string) {


    const s = steps.value.find((x) => x.id === stepId);


    if (s) {


      s.status = status as TaskStepItem["status"];


      if (detail != null) s.detail = detail;


      if (result != null) s.result = result;


    }


  }





/**
 * 设置任务暂停（待用户决策），记录原因与提示。
 * @param reason 暂停原因
 * @param message 提示文案
 */
  function setPause(reason: string, message: string) {


    paused.value = true;


    pauseReason.value = reason;


    pauseMessage.value = message;


  }





/**
 * 标记任务完成（清除运行/暂停态）。
 */
  function setDone() {


    if (plan.value) plan.value.status = "completed";


    paused.value = false;


  }





/**
 * 清空任务状态（新会话/重置）。
 */
  function clear() {


    plan.value = null;


    steps.value = [];


    paused.value = false;


    pauseReason.value = "";


    pauseMessage.value = "";


  }





  return { plan, steps, paused, pauseReason, pauseMessage, progress, setPlan, updateStep, setPause, setDone, clear };


});




