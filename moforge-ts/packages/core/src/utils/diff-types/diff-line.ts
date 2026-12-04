/**
 * DiffLine 类型。
 *
 * 由 code-style-ts 从 `diff.ts` 提取（逻辑与类型分离）。
 */

export interface DiffLine {
  /** 行类型：'context' 上下文 / 'add' 新增 / 'del' 删除 */
  type: "context" | "add" | "del";
  /** 行内容（不含前缀符号） */
  text: string;
  /** 旧文件行号（del/context 有值） */
  oldNo?: number;
  /** 新文件行号（add/context 有值） */
  newNo?: number;
}
