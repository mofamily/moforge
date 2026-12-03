/**
 * 批量问卷的单个问题（core→前端，F1 多题向导）。
 */
export interface InterruptQuestion {
  /** 批内唯一 id，回传锚点 */
  qid: string;
  kind: "choice" | "input";
  question: string;
  /** #239：多选题——用户可勾选多个选项、且可取消其中任一项；缺省为单选 */
  multiple?: boolean;
  options?: { id: string; label: string }[];
  allowCustom?: boolean;
  mask?: boolean;
  placeholder?: string;
  supplement?: boolean;
}
