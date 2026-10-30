/**
 * TimelineStepItem 类型。
 *
 * 由 code-style-ts 从 `timeline.ts` 提取（逻辑与类型分离）。
 */
import type { TimelineToolCallItem } from "./timeline-tool-call-item";

export interface TimelineStepItem {
  /** 节点类型标识 */
  kind: "step";
  /** 节点 id */
  id: string;
  /** 所属计划 id */
  planId: string;
  /** 步骤 id（对应后端） */
  stepId: string;
  /** 步骤序号 */
  stepIndex: number;
  /** 步骤标题 */
  title: string;
  /** 步骤状态 */
  status: "pending" | "running" | "completed" | "failed" | "skipped" | "paused";
  /** 流式累积的步骤文本 */
  streamedText: string;
  /** 最终摘要（可选） */
  finalSummary?: string;
  /** 该步骤下的工具调用列表 */
  toolCalls: TimelineToolCallItem[];
  /** 卡片是否展开 */
  expanded: boolean;
  /** 是否在时间线中可见（pending 步骤默认隐藏，避免剧透） */
  visible: boolean;
}