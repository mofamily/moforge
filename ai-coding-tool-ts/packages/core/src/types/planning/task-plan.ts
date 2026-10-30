/**
 * 任务计划：一组有序步骤 + 可选规划推理。
 */
import type { TaskStep } from "./task-step";
export interface TaskPlan {
  id: string;
  steps: TaskStep[];
  totalComplexity: number;
  estimatedDuration: string;
  /** 规划推理（G1 深度思考）：Provider 吐出的 reasoning_content 或轻量调用产出，供 thinking(plan) 事件与 user_profile 嵌入 */
  reasoning?: string;
}
