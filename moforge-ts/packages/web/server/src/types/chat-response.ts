/**
 * ChatResponse 类型。
 *
 * 由 code-style-ts 从 `types/index.ts` 拆分（每 interface 一文件）。
 */

export interface ChatResponse {
  /** 会话 ID */
  sessionId: string;
  /** 消息 ID */
  messageId: string;
  /** 回复内容 */
  content: string;
}