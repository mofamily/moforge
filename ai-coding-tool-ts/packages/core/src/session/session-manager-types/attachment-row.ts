/**
 * AttachmentRow 类型。
 *
 * 由 code-style-ts 从 `session-manager.ts` 提取（逻辑与类型分离）。
 */

export interface AttachmentRow {
  id: string;
  sessionId: string;
  messageId?: string;
  kind: string;
  mime: string;
  ext: string;
  size: number;
  storedPath: string;
}
