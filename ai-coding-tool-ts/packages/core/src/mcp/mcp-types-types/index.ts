/**
 * `mcp-types.ts` 类型统一出口（每 interface 一文件，自动拆分）。
 *
 * 本桶 re-export 同目录各类型文件，供上层 `mcp-types.ts` 薄桶引用。
 */
export * from "./json-rpc-request";
export * from "./json-rpc-response";
export * from "./json-rpc-error";
export * from "./json-rpc-notification";
export * from "./json-rpc-message";
export * from "./initialize-params";
export * from "./initialize-result";
export * from "./tool-definition";
export * from "./list-tools-result";
export * from "./call-tool-params";
export * from "./call-tool-result";
export * from "./mcp-server-config";
export * from "./mcp-spawn-options";
