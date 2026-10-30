/**
 * ChatAttachment 类型。
 *
 * 由 code-style-ts 从 `chat.ts` 提取（逻辑与类型分离）。
 */

export interface ChatAttachment {
  /** 附件 id（对应后端 attachments 表主键，取回端点 /api/chat/attachment/<id> 使用） */
  id: string;
  /** 类别：image / video / audio */
  kind: "image" | "video" | "audio";
  /** MIME 类型，如 image/png */
  mime: string;
  /** 扩展名（不含点），如 png */
  ext: string;
  /** 取回 URL：/api/chat/attachment/<id> */
  url: string;
}