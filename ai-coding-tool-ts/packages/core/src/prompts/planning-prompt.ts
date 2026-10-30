/**
 * 规划类提示词构建模块
 *
 * 任务规划（TaskPlanner）与执行评估（Evaluator）用到的 LLM 提示词集中于此，
 * 便于统一维护与调参：
 *
 * - buildPlanPrompt：将任务意图分解为有序、可嵌套的步骤计划。
 * - buildModifyPlanPrompt：按用户的变更说明修改已有计划。
 * - buildEvaluatePrompt：判定执行结果是否达成目标并给出续做建议。
 */

import type { TaskIntent, TaskPlan, ExecutionResult } from "../types";

/**
 * 构建「任务计划生成」提示词。
 *
 * 引导 LLM 将意图拆为有序步骤，标注安全等级与复杂度、建立依赖，
 * 并支持多级嵌套（subSteps）。
 *
 * @param intent 任务意图（取 goal / constraints）
 * @returns 完整提示词
 */
export function buildPlanPrompt(intent: TaskIntent): string {
  // 嵌套 subSteps 由 TaskPlanner.flattenSteps 拍平为带 depth/path 的一维步骤
  return `将以下任务分解为有序执行步骤（支持多级嵌套拆分）。每个步骤包含:
- description: 步骤描述（中文）
- 安全等级: "safe"(只读操作/搜索), "caution"(写文件/执行脚本), "danger"(删除文件/系统操作)
- complexity: 预估子步骤数(1-10)
- dependencies: 依赖的步骤序号列表(从1开始)，无依赖则为空数组
- subSteps（可选）: 若该步骤可继续细分为子步骤，给出嵌套数组（结构与顶层步骤一致，可再嵌套 subSteps）

任务目标: ${intent.goal}
约束条件: ${intent.constraints.join(", ") || "无"}

以JSON输出（仅输出JSON数组）:
[{
  "index": 1,
  "description": "步骤描述",
  "expectedOutcome": "预期产出（产物/验收标准，与描述不同）",
  "safety": "safe/caution/danger",
  "complexity": 3,
  "dependencies": [],
  "delegateable": false,
  "subagentAsync": true,
  "subSteps": []
}]

说明：
- delegateable(可选布尔)：若该步骤可独立并行、尤其长耗时（如编译/测试/长检索）或低风险重复子任务，可标记 true，主代理将委派「弱化子代理」后台执行（子代理工具集受限、不面向用户、深度上限 1）。默认 false（主代理亲身执行）。
- subagentAsync(可选布尔)：委派时是否异步（主代理派发后挂起等待唤醒），默认 true。`;
}

/**
 * 构建「修改计划」提示词。
 *
 * 基于已有计划的文本化步骤清单与用户的变更说明，让 LLM 重新生成计划。
 *
 * @param plan 原计划（取 steps 的文本化展示）
 * @param userChanges 用户的修改说明
 * @returns 完整提示词
 */
export function buildModifyPlanPrompt(plan: TaskPlan, userChanges: string): string {
  const currentSteps = plan.steps
    .map((s) => `${s.index}. [${s.safety.level}] ${s.description}`)
    .join("\n");

  return `修改以下任务计划（允许嵌套 subSteps）。修改要求: ${userChanges}

当前计划:
${currentSteps}

以JSON数组输出新计划（仅输出JSON）:
[{
  "index": 1,
  "description": "步骤描述",
  "expectedOutcome": "预期产出（产物/验收标准，与描述不同）",
  "safety": "safe/caution/danger",
  "complexity": 3,
  "dependencies": [],
  "delegateable": false,
  "subagentAsync": true,
  "subSteps": []
}]

说明：
- delegateable(可选布尔)：若该步骤可独立并行、尤其长耗时（如编译/测试/长检索）或低风险重复子任务，可标记 true，主代理将委派「弱化子代理」后台执行（子代理工具集受限、不面向用户、深度上限 1）。默认 false（主代理亲身执行）。
- subagentAsync(可选布尔)：委派时是否异步（主代理派发后挂起等待唤醒），默认 true。`;
}

/**
 * 构建「执行结果评估」提示词。
 *
 * 基于原始目标、执行统计与步骤清单，让 LLM 判定目标是否达成并给出续做建议。
 *
 * @param intent 原始任务意图（取 goal）
 * @param result 本轮执行结果（取 summary 与 steps）
 * @returns 完整提示词
 */
export function buildEvaluatePrompt(intent: TaskIntent, result: ExecutionResult): string {
  const stepsSummary = result.steps
    .map((s) => `  ${s.index}. [${s.status}] ${s.description}`)
    .join("\n");

  return `判断以下任务执行结果是否达到目标。

原始目标: ${intent.goal}
执行统计: 成功 ${result.summary.succeeded} 步, 失败 ${result.summary.failed} 步, 跳过 ${result.summary.skipped} 步
步骤清单:
${stepsSummary}

以JSON输出（仅输出JSON）:
{
  "goalAchieved": true/false,
  "suggestions": ["如有未完成部分，建议下一步操作"]
}`;
}
