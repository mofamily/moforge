/**
 * ActiveToolCall 类型。
 *
 * 由 code-style-ts 从 `types.ts` 提取（逻辑与类型分离）。
 */

export interface ActiveToolCall {
  id: string;
  name: string;
  params?: unknown;
  riskLevel: string;
  requiresApproval: boolean;
  status: "pending" | "running" | "success" | "error" | "awaiting_approval";
  result?: unknown;
}