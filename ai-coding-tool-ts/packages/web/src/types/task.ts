/**
 * 任务面板视图类型（从 stores/task.ts 拆出，供 InlineStepView / InterruptCard 等组件跨文件引用）
 */
import type { TaskStepItem, TaskPlanItem, PlanConfirmData, InterruptView } from "./task-types";
export type { TaskStepItem, TaskPlanItem, PlanConfirmData, InterruptView } from "./task-types";

/** 单个任务步骤的展示模型（由后端 TaskStateSnapshot 转换而来） */

/** 当前计划的轻量摘要 */

/** 计划确认弹窗所需的数据 */

/** 当前待处理的中断（HITL，§4.6）：前端据此在对应步骤节点渲染 InterruptCard */

