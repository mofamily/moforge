/**
 * 工具执行结果：成功标志 + 输出 + 可选错误与元数据。
 */
export interface ToolResult {
  success: boolean;
  output: string;
  error?: string;
  metadata?: Record<string, unknown>;
}
