/**
 * PendingConfirmation 类型。
 *
 * 由 code-style-ts 从 `ws.ts` 提取（逻辑与类型分离）。
 */

export interface PendingConfirmation {
  /** 确认请求 id */
  confirmId: string;
  /** 提示信息 */
  message: string;
  /** 关联工具名称（可选） */
  toolName?: string;
  /** 风险等级（可选） */
  riskLevel?: string;
}