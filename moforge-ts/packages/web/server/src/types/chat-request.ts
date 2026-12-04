/**
 * ChatRequest 类型。
 *
 * 由 code-style-ts 从 `types/index.ts` 拆分（每 interface 一文件）。
 */

export interface ChatRequest {
  /** 会话 ID */
  sessionId: string;
  /** 用户消息文本 */
  message: string;
}