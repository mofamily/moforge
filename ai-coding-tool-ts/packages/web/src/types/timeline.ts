/**
 * 时间线视图类型（从 stores/timeline.ts 拆出，供 MessageBubble / ToolCallGroup 等组件跨文件引用）
 */

import type { ChatMessage } from "./chat";

/** 时间线中的一条聊天消息节点 */
export interface TimelineMessageItem {
  /** 节点类型标识 */
  kind: "message";
  /** 消息 id */
  id: string;
  /** 消息角色 */
  role: ChatMessage["role"];
  /** 文本内容 */
  content: string;
  /** 附图（可选） */
  images?: { dataUrl: string }[];
  /** 时间戳 */
  timestamp: number;
  /** 是否流式输出中 */
  streaming?: boolean;
}

/** 时间线中内嵌于步骤的单个工具调用记录 */
export interface TimelineToolCallItem {
  /** 工具调用 id */
  toolCallId: string;
  /** 所属步骤 id */
  stepId: string;
  /** 工具名称 */
  toolName: string;
  /** 调用状态 */
  status: "running" | "success" | "error";
  /** 输入参数文本（JSON 缩进，可选） */
  inputText?: string;
  /** 输出文本（可选） */
  outputText?: string;
  /** 错误文本（可选） */
  errorText?: string;
}

/** 时间线中的任务步骤节点，聚合步骤文本与工具调用 */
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

/** 时间线条目：消息节点或步骤节点的联合类型 */
export type TimelineItem = TimelineMessageItem | TimelineStepItem;
