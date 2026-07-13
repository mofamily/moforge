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
  /** 工具名称（调用时的标识） */
  name: string;
  /** 工具描述，LLM 据此判断何时调用 */
  description?: string;
  /** 入参 JSON Schema（LLM 按此生成 arguments） */
  inputSchema: {
    type: 'object';
    properties?: Record<string, { type: string; description?: string; enum?: string[] }>;
    required?: string[];
  };
}

export interface ListToolsResult {
  /** 服务端提供的工具列表 */
  tools: ToolDefinition[];
}

export interface CallToolParams {
  /** 要调用的工具名 */
  name: string;
  /** 工具入参 */
  arguments?: Record<string, unknown>;
}

export interface CallToolResult {
  /** 工具返回的内容块（文本/图片/资源） */
  content: Array<{
    type: 'text' | 'image' | 'resource';
    text?: string;
    data?: string;
    mimeType?: string;
  }>;
  /** 是否为错误结果（工具执行失败但协议层成功） */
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
