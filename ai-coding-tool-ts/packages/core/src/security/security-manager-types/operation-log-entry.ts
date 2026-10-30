/**
 * OperationLogEntry 类型。
 *
 * 由 code-style-ts 从 `security-manager.ts` 提取（逻辑与类型分离）。
 */

export interface OperationLogEntry {
  timestamp: string;
  tool: string;
  params: string;
  success: boolean;
  outputPreview: string;
}
