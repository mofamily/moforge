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

import { McpStdioTransport } from "./mcp-transport";
import type { McpSpawnOptions } from "./mcp-types";
import type {
  InitializeParams,
  InitializeResult,
  ToolDefinition,
  ListToolsResult,
  CallToolParams,
  CallToolResult,
} from "./mcp-types";

/** MCP 协议版本，initialize 握手时协商 */
const PROTOCOL_VERSION = "2024-11-05";

/**
 * MCP 客户端：在 transport（stdio + JSON-RPC）之上提供协议级操作。
 *
 * 负责握手（initialize）、列举工具（tools/list）、调用工具（tools/call），
 * 并维护连接状态与服务端版本信息。
 */
export class McpClient {
  /** 服务器名称（配置 key，用于日志与工具前缀） */
  readonly name: string;
  /** 启动命令（如 npx -y @mcp/server-filesystem /workspace） */
  readonly command: string;
  /** 底层 stdio 传输层 */
  private transport: McpStdioTransport;
  /** 是否已成功完成握手 */
  private connected = false;
  /** 服务端名称（握手后填充） */
  private serverName = "";
  /** 服务端版本（握手后填充） */
  private serverVersion = "";

  /** 创建客户端并实例化传输层（尚未连接，需先 connect） */
  constructor(name: string, command: string) {
    this.name = name;
    this.command = command;
    this.transport = new McpStdioTransport();
  }

  /** 连接到 MCP 服务器并完成握手 */
  async connect(spawnOpts: McpSpawnOptions = {}): Promise<void> {
    // #176：把 cwd / env 白名单交给 transport，不再让 MCP 子进程裸继承宿主环境
    await this.transport.start(this.command, spawnOpts);

    const initParams: InitializeParams = {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      clientInfo: { name: `moforge/${this.name}`, version: "0.1.0" }, // 对外客户端标识：随品牌收口改 moforge（#225）；旧名无持久化依赖，可直接换
    };

    const response = await this.transport.request(
      "initialize",
      initParams as unknown as Record<string, unknown>,
    );
    if (response.error) {
      throw new Error(`MCP initialize failed: ${response.error.message}`);
    }

    const result = response.result as InitializeResult;
    this.serverName = result.serverInfo?.name ?? "";
    this.serverVersion = result.serverInfo?.version ?? "";
    this.connected = true;
  }

  /** 列出服务端所有工具 */
  async listTools(): Promise<ToolDefinition[]> {
    const response = await this.transport.request("tools/list");
    if (response.error) {
      throw new Error(`MCP tools/list failed: ${response.error.message}`);
    }
    return (response.result as ListToolsResult).tools ?? [];
  }

  /** 调用远程工具 */
  async callTool(toolName: string, params?: Record<string, unknown>): Promise<CallToolResult> {
    const callParams: CallToolParams = { name: toolName, arguments: params };
    const response = await this.transport.request(
      "tools/call",
      callParams as unknown as Record<string, unknown>,
    );
    if (response.error) {
      return {
        content: [{ type: "text", text: `MCP Error: ${response.error.message}` }],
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

  /** 是否已连接（握手成功后为真） */
  isConnected(): boolean {
    return this.connected;
  }

  /** 返回服务端标识 "name vVersion"，用于日志展示 */
  getServerInfo(): string {
    return `${this.serverName} v${this.serverVersion}`;
  }
}
