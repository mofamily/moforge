/**
 * VisionContent 类型。
 *
 * 由 code-style-ts 从 `ws.ts` 提取（逻辑与类型分离）。
 *
 * #115 自审修复：原抽取文件被截断——止于 text 成员（无结尾分号），image_url 成员遗留在 ws.ts
 * 形成悬空语法。此处恢复完整联合类型（与多模态消息发送路径的载荷一致）。
 */
export type VisionContent =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } };
