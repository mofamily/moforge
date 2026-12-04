/**
 * Tool call record。
 *
 * 导出符号：ToolCallRecord。
 */
import type { ToolResult } from "../tool";

/**
 * 单次工具调用记录（落库用）。
 */
export interface ToolCallRecord {
  id: string;
  toolName: string;
  request: Record<string, unknown>;
  response: ToolResult;
  status: "success" | "error" | "timeout";
  durationMs: number;
  timestamp: string;
}
