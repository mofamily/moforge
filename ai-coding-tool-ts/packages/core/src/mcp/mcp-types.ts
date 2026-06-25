/**
 * MCP (Model Context Protocol) JSON-RPC 2.0 类型定义
 *
 * Specification: https://spec.modelcontextprotocol.io/
 */

// ---- JSON-RPC 核心 ----

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number;
  result?: unknown;
  error?: JsonRpcError;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: Record<string, unknown>;
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcResponse | JsonRpcNotification;

// ---- MCP 协议方法 ----

export interface InitializeParams {
  protocolVersion: string;
  capabilities: { tools?: Record<string, unknown>; resources?: Record<string, unknown> };
  clientInfo: { name: string; version: string };
}

export interface InitializeResult {
  protocolVersion: string;
  capabilities: { tools?: Record<string, unknown>; resources?: Record<string, unknown> };
  serverInfo: { name: string; version: string };
}

export interface ToolDefinition {
  name: string;
  description?: string;
  inputSchema: {
    type: 'object';
    properties?: Record<string, { type: string; description?: string; enum?: string[] }>;
    required?: string[];
  };
}

export interface ListToolsResult {
  tools: ToolDefinition[];
}

export interface CallToolParams {
  name: string;
  arguments?: Record<string, unknown>;
}

export interface CallToolResult {
  content: Array<{
    type: 'text' | 'image' | 'resource';
    text?: string;
    data?: string;
    mimeType?: string;
  }>;
  isError?: boolean;
}

// ---- MCP Server 配置 ----

export interface McpServerConfig {
  /** 命令 (如 'npx -y @modelcontextprotocol/server-filesystem /workspace') */
  command: string;
  /** 启动参数 */
  args?: string[];
  /** 环境变量 */
  env?: Record<string, string>;
}
