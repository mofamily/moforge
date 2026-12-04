/**
 * TimelineMessageItem 类型。
 *
 * 由 code-style-ts 从 `timeline.ts` 提取（逻辑与类型分离）。
 */
import type { ChatMessage } from "../chat";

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