/**
 * AttachmentMeta 类型。
 *
 * 由 code-style-ts 从 `agent-service.ts` 提取（逻辑与类型分离）。
 */

export interface AttachmentMeta {
  /** 附件 id（对应 attachments 表主键，取回端点用） */
  id: string;
  /** 类别：image / video / audio */
  kind: string;
  /** MIME 类型 */
  mime: string;
  /** 扩展名（不含点） */
  ext: string;
  /** 取回 URL：/api/chat/attachment/<id> */
  url: string;
}