/**
 * 批量问卷已解决后回传的结构化问答条目（落执行流内联回显，#47）。
 */
export interface AskResolvedItem {
  qid: string;
  kind: "choice" | "input";
  question: string;
  /** 已 renderResponse 后的可读答案（选项显 label，自定义显原文，补充题加「补充：」前缀） */
  answerText: string;
  supplement?: boolean;
  options?: { id: string; label: string }[];
}
