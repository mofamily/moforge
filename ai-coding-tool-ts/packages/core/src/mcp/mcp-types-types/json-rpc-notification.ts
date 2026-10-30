/**
 * JsonRpcNotification 类型。
 *
 * 由 code-style-ts 从 `mcp-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, unknown>;
}

