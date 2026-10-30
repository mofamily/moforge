/**
 * AskResolvedItem 类型。
 *
 * 由 code-style-ts 从 `types.ts` 提取（逻辑与类型分离）。
 */

export interface AskResolvedItem {
  qid: string;
  kind: "choice" | "input";
  question: string;
  answerText: string;
  supplement?: boolean;
  options?: { id: string; label: string }[];
}