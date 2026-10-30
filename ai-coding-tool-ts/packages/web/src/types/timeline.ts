/**
 * 时间线视图类型（从 stores/timeline.ts 拆出，供 MessageBubble / ToolCallGroup 等组件跨文件引用）
 */
import type { TimelineMessageItem, TimelineToolCallItem, TimelineStepItem, TimelineItem } from "./timeline-types";
export type { TimelineMessageItem, TimelineToolCallItem, TimelineStepItem, TimelineItem } from "./timeline-types";

import type { ChatMessage } from "./chat";

/** 时间线中的一条聊天消息节点 */

/** 时间线中内嵌于步骤的单个工具调用记录 */

/** 时间线中的任务步骤节点，聚合步骤文本与工具调用 */

/** 时间线条目：消息节点或步骤节点的联合类型 */

