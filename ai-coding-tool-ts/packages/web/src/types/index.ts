/**
 * Web 端共享类型统一出口（由原单文件 src/types.ts 目录化而来）
 *
 * - ws.ts       WebSocket 事件协议（WSMessage / ActiveToolCall / PendingConfirmation 等）
 * - chat.ts     聊天消息视图（ChatMessage）
 * - timeline.ts 时间线视图（TimelineItem / TimelineStepItem / TimelineToolCallItem）
 * - task.ts     任务面板视图（TaskStepItem / TaskPlanItem / InterruptView）
 * - project.ts  项目/工作区视图（ProjectFile / FileChangeLite / FileStatus）
 *
 * 旧导入路径 `../types` 不受影响（解析到本文件）。
 */

export * from "./ws";
export * from "./chat";
export * from "./timeline";
export * from "./task";
export * from "./project";

// 便捷 re-export：core 权威类型（前端组件常用，避免各处直接依赖包内部路径）
export type { TaskPlanStep, TaskSummary, InterruptResponse } from "@ai-tool/core";
