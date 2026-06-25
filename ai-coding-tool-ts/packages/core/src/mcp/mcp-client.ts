/**
 * MCP Client
 *
 * 在 transport 之上提供 MCP 协议级别操作：
 * - initialize: 握手并协商能力
 * - listTools: 获取服务端工具列表
 * - callTool: 调用远程工具
 *
 * 用法:
 *   const client = new McpClient('filesystem', 'npx -y @mcp/server-filesystem /workspace');
 *   await client.connect();
 *   const tools = await client.listTools();
 *   const result = await client.callTool('read_file', { path: '/tmp/test.txt' });
 *   client.disconnect();
 */

import { McpStdioTransport } from './mcp-transport';
import type {
  InitializeParams,
  InitializeResult,
  ToolDefinition,
  ListToolsResult,
  CallToolParams,
  CallToolResult,
} from './mcp-types';

const PROTOCOL_VERSION = '2024-11-05';

export class McpClient {
  readonly name: string;
  readonly command: string;
  private transport: McpStdioTransport;
  private connected = false;
  private serverName = '';
  private serverVersion = '';

  constructor(name: string, command: string) {
    this.name = name;
    this.command = command;
    this.transport = new McpStdioTransport();
  }

  /** 连接到 MCP 服务器并完成握手 */
  async connect(): Promise<void> {
    await this.transport.start(this.command);

    const initParams: InitializeParams = {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      clientInfo: { name: `ai-coding-tool/${this.name}`, version: '0.1.0' },
    };

    const response = await this.transport.request('initialize', initParams as unknown as Record<string, unknown>);
    if (response.error) {
      throw new Error(`MCP initialize failed: ${response.error.message}`);
    }

    const result = response.result as InitializeResult;
    this.serverName = result.serverInfo?.name ?? '';
    this.serverVersion = result.serverInfo?.version ?? '';
    this.connected = true;
  }

  /** 列出服务端所有工具 */
  async listTools(): Promise<ToolDefinition[]> {
    const response = await this.transport.request('tools/list');
    if (response.error) {
      throw new Error(`MCP tools/list failed: ${response.error.message}`);
    }
    return (response.result as ListToolsResult).tools ?? [];
  }

  /** 调用远程工具 */
  async callTool(toolName: string, params?: Record<string, unknown>): Promise<CallToolResult> {
    const callParams: CallToolParams = { name: toolName, arguments: params };
    const response = await this.transport.request('tools/call', callParams as unknown as Record<string, unknown>);
    if (response.error) {
      return {
        content: [{ type: 'text', text: `MCP Error: ${response.error.message}` }],
        isError: true,
      };
    }
    return response.result as CallToolResult;
  }

  /** 断开连接 */
  async disconnect(): Promise<void> {
    this.connected = false;
    await this.transport.stop();
  }

  isConnected(): boolean {
    return this.connected;
  }

  getServerInfo(): string {
    return `${this.serverName} v${this.serverVersion}`;
  }
}
