/**
 * types.ts — 桌面端共享类型定义。
 *
 * 集中定义 Agent 事件流（WSMessage）、工具调用审批（PendingConfirmation）等
 * 跨组件 / store 复用的类型。后端通过 WebSocket 推送的每条消息都符合 WSMessage 形状。
 *
 * WSMessage 已对齐后端权威契约
 * （packages/web/server/src/types/index.ts 与 packages/web/src/types/ws.ts 镜像）：
 * 统一用 `interrupt` 承载工具授权/HITL，用 `path` 承载文件变更（不再使用旧的
 * `tool_approval_request` / `filePath`）。
 */
import type { TrustGrant, ActiveToolCall, ChatInputImage, VisionContent, PendingConfirmation, AskResolvedItem, WSMessage } from "./types-types";
export type { TrustGrant, ActiveToolCall, ChatInputImage, VisionContent, PendingConfirmation, AskResolvedItem, WSMessage } from "./types-types";

// 单一权威「计划步骤」「总结」「中断响应」「轨迹」类型来自 core
import type { TaskPlanStep, TaskSummary, InterruptResponse, TraceEntry } from "@ai-tool/core";

/** 授权渐进信任项（trust_list 事件，§4.8.2）。 */

/** ActiveToolCall — 进行中的工具调用详情（含风险等级与审批态）。 */

/** ChatInputImage — 聊天输入框中的一张待发送图片。 */

/** VisionContent — 发送给多模态模型的消息内容。 */
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } };

/** PendingConfirmation — 等待用户审批的中断（HITL，统一 interrupt 事件）。 */

/** AskResolvedItem — 批量问卷已解决的结构化问答条目。 */

/**
 * WSMessage — 后端经 WebSocket 推送的事件消息联合类型（对齐后端权威契约）。
 *
 * `type` 区分事件种类，其余字段为各类事件携带的可选载荷。新增事件类型时在此处补充。
 */

/** 用户对一次中断的响应（与 core InterruptResponse 对齐，回传 interrupt_result 用）。 */
export type { InterruptResponse };

