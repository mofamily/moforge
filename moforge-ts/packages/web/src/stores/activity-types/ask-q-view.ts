/**
 * AskQView 类型。
 *
 * 由 code-style-ts 从 `activity.ts` 提取（逻辑与类型分离）。
 */

export interface AskQView {
  qid: string;
  kind: "choice" | "input";
  question: string;
  options?: { id: string; label: string }[];
  allowCustom?: boolean;
  supplement?: boolean;
  placeholder?: string;
}