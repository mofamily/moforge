/**
 * ChatInputImage 类型。
 *
 * 由 code-style-ts 从 `types.ts` 提取（逻辑与类型分离）。
 */

export interface ChatInputImage {
  id?: string;
  file?: File;
  dataUrl: string;
}