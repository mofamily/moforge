/**
 * ListToolsResult 类型。
 *
 * 由 code-style-ts 从 `mcp-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */
import type { ToolDefinition } from "./tool-definition";

export interface ListToolsResult {
  /** 服务端提供的工具列表 */
  tools: ToolDefinition[];
}

