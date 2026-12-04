/**
 * InitializeResult 类型。
 *
 * 由 code-style-ts 从 `mcp-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface InitializeResult {
  protocolVersion: string;
  capabilities: { tools?: Record<string, unknown>; resources?: Record<string, unknown> };
  serverInfo: { name: string; version: string };
}

