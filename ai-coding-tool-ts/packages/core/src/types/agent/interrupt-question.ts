/**
 * 批量问卷的单个问题（core→前端，F1 多题向导）。
 */
export interface InterruptQuestion {
  /** 批内唯一 id，回传锚点 */
  qid: string;
  kind: "choice" | "input";
  question: string;
  options?: { id: string; label: string }[];
  allowCustom?: boolean;
  mask?: boolean;
  placeholder?: string;
  supplement?: boolean;
}
