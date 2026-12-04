/**
 * ActiveToolCall 类型。
 *
 * 由 code-style-ts 从 `ws.ts` 提取（逻辑与类型分离）。
 */

export interface ActiveToolCall {
  /** 工具调用 id */
  id: string;
  /** 工具名称 */
  name: string;
  /** 入参（可选） */
  params?: unknown;
  /** 风险等级 */
  riskLevel: string;
  /** 是否需要用户确认 */
  requiresApproval: boolean;
  /** 执行状态 */
  status: "pending" | "running" | "success" | "error" | "awaiting_approval";
  /** 返回结果（可选） */
  result?: unknown;
}