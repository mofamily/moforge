/**
 * ChatInputImage 类型。
 *
 * 由 code-style-ts 从 `ws.ts` 提取（逻辑与类型分离）。
 */

export interface ChatInputImage {
  /** 图片唯一 id（可选：纯 dataUrl 预览场景下 TaskInputCard 仅产出 dataUrl） */
  id?: string;
  /** 原始文件对象（可选：上传附件时取 mime；仅内联发送可缺省） */
  file?: File;
  /** 预览用的 data URL */
  dataUrl: string;
}