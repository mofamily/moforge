/**
 * 工具系统相关类型（ToolDefinition / Tool / ToolContext / ToolResult）
 */

import type { LLMProvider } from "./llm";

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>; // JSON Schema
  };
}

export type RiskLevel = "safe" | "moderate" | "dangerous"; // safe=无副作用；moderate=需留意；dangerous=高危，通常须人工审批

export interface Tool {
  definition: ToolDefinition;
  riskLevel: RiskLevel;
  requiresApproval: boolean;
  handler: (params: Record<string, unknown>, context: ToolContext) => Promise<ToolResult>;
}

export interface ToolContext {
  /** 工具执行的工作区根目录，用于安全路径校验 */
  workspacePath: string;
  /** 当前会话 ID */
  sessionId: string;
  /**
   * 当前会话的 LLM Provider（§4.6.2，供 image_describe 等多模态工具调用）。
   * 可选：历史回放/测试场景构造 context 时可能不传。
   */
  provider?: LLMProvider;
  /** 当前会话使用的模型名（供工具按需传入 provider.chat） */
  model?: string;
  /**
   * 文件工具写/改/删后回调（§6.3/§6.10）：携带旧/新内容，由 AgentLoop 转为 file_changed 事件。
   * 可选——历史回放/测试场景构造 context 时可能不传。
   */
  onFileChanged?: (
    path: string,
    operation: "create" | "modify" | "delete",
    oldContent: string,
    newContent: string,
  ) => void;
}

export interface ToolResult {
  success: boolean;
  output: string;
  error?: string;
  metadata?: Record<string, unknown>;
}
