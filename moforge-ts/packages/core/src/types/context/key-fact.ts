/**
 * 关键事实（分层记忆的基本单元）：决策 / 需求 / 约束 / 发现。
 */
export interface KeyFact {
  id: string;
  category: "decision" | "requirement" | "constraint" | "finding"; // 关键事实类别：决策/需求/约束/发现
  content: string;
  turnId: number;
  timestamp: number;
}
