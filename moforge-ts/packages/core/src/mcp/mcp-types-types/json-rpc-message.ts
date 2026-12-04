/**
 * JsonRpcMessage 类型。
 *
 * 由 code-style-ts 从 `mcp-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */
import type { JsonRpcNotification } from "./json-rpc-notification";
import type { JsonRpcRequest } from "./json-rpc-request";
import type { JsonRpcResponse } from "./json-rpc-response";

export type JsonRpcMessage = JsonRpcRequest | JsonRpcResponse | JsonRpcNotification;

// ---- MCP 协议方法 ----

