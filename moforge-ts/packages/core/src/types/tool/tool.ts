/**
 * Tool。
 *
 * 导出符号：Tool。
 */
import type { ToolDefinition } from "./tool-definition";
import type { RiskLevel } from "./risk-level";
import type { ToolContext } from "./tool-context";
import type { ToolResult } from "./tool-result";

/**
 * 可注册工具：定义 + 风险元数据 + 处理函数。
 *
 * handler 接收 LLM 下发的参数与运行上下文，返回结构化执行结果。
 */
export interface Tool {
  definition: ToolDefinition;
  riskLevel: RiskLevel;
  requiresApproval: boolean;
  handler: (params: Record<string, unknown>, context: ToolContext) => Promise<ToolResult>;
}
