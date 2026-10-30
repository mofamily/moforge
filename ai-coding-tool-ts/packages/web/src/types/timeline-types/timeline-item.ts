/**
 * TimelineItem 类型。
 *
 * 由 code-style-ts 从 `timeline.ts` 提取（逻辑与类型分离）。
 */
import type { TimelineMessageItem } from "./timeline-message-item";
import type { TimelineStepItem } from "./timeline-step-item";

export type TimelineItem = TimelineMessageItem | TimelineStepItem;