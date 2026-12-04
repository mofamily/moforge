/**
 * 富内容块：文本或图片 URL（多模态消息用）。
 */
export interface ContentBlock {
  type: "text" | "image_url";
  text?: string;
  image_url?: { url: string };
}
