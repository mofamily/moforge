/**
 * ToolDefinition 类型。
 *
 * 由 code-style-ts 从 `mcp-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface ToolDefinition {
  /** 工具名称（调用时的标识） */
  name: string;
  /** 工具描述，LLM 据此判断何时调用 */
  description?: string;
  /** 入参 JSON Schema（LLM 按此生成 arguments） */
  inputSchema: {
    type: "object";
    properties?: Record<string, { type: string; description?: string; enum?: string[] }>;
    required?: string[];
  };
}

