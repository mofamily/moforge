/**
 * AskAView 类型。
 *
 * 由 code-style-ts 从 `activity.ts` 提取（逻辑与类型分离）。
 */

export interface AskAView {
  qid: string;
  kind: "choice" | "input";
  /** 已渲染的可读答案（选项显 label / 自定义显原文 / 补充题加「补充：」） */
  answerText: string;
  supplement?: boolean;
}