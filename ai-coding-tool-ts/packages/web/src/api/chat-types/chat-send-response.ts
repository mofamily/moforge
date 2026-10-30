/**
 * ChatSendResponse 类型。
 *
 * 由 code-style-ts 从 `chat.ts` 提取（逻辑与类型分离）。
 */

export interface ChatSendResponse {
  /** 归属的会话 id */
  sessionId: string;
  /** 受理状态，固定为 "accepted" */
  status: "accepted";
  /** 服务端回执信息 */
  message: string;
}