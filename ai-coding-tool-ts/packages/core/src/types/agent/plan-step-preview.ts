/**
 * 规划过程中的「步骤预览项」（#167）。
 *
 * 创建于 2026-10-18 03:11:45。
 *
 * 计划 JSON 体积大（实测 43 步要 3 分多钟才能生成完），旧实现把整个流攒完才解析，
 * 期间任务面板只能空着。本类型承载「边生成边下发」的已闭合顶层步骤。
 */
export interface PlanStepPreview {
  /** 步骤序号（取 LLM 给的 index，缺失时按已闭合数量推算） */
  index: number;
  /** 步骤描述 */
  description: string;
  /** 预期产出（LLM 有给则带上，供预览更可读） */
  expectedOutcome?: string;
}
