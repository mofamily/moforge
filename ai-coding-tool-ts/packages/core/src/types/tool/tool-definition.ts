/**
 * 工具定义（OpenAI 函数调用协议格式）。
 *
 * 描述一个可被 LLM 调用的工具：名称、自然语言描述、JSON Schema 参数。
 * 由 {@link Tool} 包裹并注册进工具注册表。
 */
export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>; // JSON Schema
  };
}
