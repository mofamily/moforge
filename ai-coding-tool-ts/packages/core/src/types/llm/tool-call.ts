/**
 * 工具调用（LLM 返回的函数调用描述）。
 *
 * function.arguments 为 JSON 字符串，需由调用方解析为参数对象。
 */
export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string; // JSON string
  };
}
