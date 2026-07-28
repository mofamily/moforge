/**
 * MCP Manager
 *
 * 管理多个 MCP 服务器连接，将远程工具代理为 ToolRegistry 兼容的工具定义。
 *
 * 配置来源 (优先级):
 * 1. .aitoolrc 文件中的 # MCP Servers 段
 * 2. ~/.ai-coding-tool/config.json 中的 mcpServers 字段
 *
 * 配置格式:
 *   # MCP Servers
 *   mcp_servers:
 *     filesystem: npx -y @modelcontextprotocol/server-filesystem /workspace
 *     postgres: npx -y @modelcontextprotocol/server-postgres postgresql://localhost/mydb
 *
 * 用法:
 *   const manager = new McpManager();
 *   await manager.loadFromConfig();              // 从 .aitoolrc 加载
 *   await manager.connectAll();                  // 连接所有服务器
 *   const tools = manager.getProxyToolDefs();    // 获取代理工具定义
 *   toolRegistry.registerAll(tools);             // 注册到工具系统
 */

import { McpClient } from "./mcp-client";
import { readFileSync } from "fs";
import path from "path";
import os from "os";
import type { ToolDefinition, McpServerConfig } from "./mcp-types";
import type { Tool } from "../types";

/** 代理工具名前缀，避免与内置工具冲突 */
const PROXY_PREFIX = "mcp_";

export class McpManager {
  /** 已创建（可能未连接成功）的 MCP 客户端，按服务器名索引 */
  private clients: Map<string, McpClient> = new Map();

  /**
   * 从 .aitoolrc 或 ~/.ai-coding-tool/config.json 解析 MCP 服务器配置。
   */
  loadServerConfigs(workspacePath?: string): Map<string, McpServerConfig> {
    const configs = new Map<string, McpServerConfig>();

    // 1. 从项目 .aitoolrc 加载
    if (workspacePath) {
      const ruleFiles = [".aitoolrc", ".cursorrules"];
      for (const file of ruleFiles) {
        try {
          const content = readFileSync(path.join(workspacePath, file), "utf-8");
          const projectConfigs = this.parseMcpServers(content);
          for (const [name, cfg] of projectConfigs) {
            configs.set(name, cfg);
          }
          if (projectConfigs.size > 0) break;
        } catch {
          /* file not found */
        }
      }
    }

    // 2. 从全局 config.json 加载 (优先级低于项目配置)
    try {
      const configPath = path.join(os.homedir(), ".ai-coding-tool", "config.json");
      const config = JSON.parse(readFileSync(configPath, "utf-8"));
      const mcpServers = config.mcpServers as Record<string, string | McpServerConfig> | undefined;
      if (mcpServers) {
        for (const [name, cfg] of Object.entries(mcpServers)) {
          if (!configs.has(name)) {
            if (typeof cfg === "string") {
              configs.set(name, { command: cfg });
            } else {
              configs.set(name, cfg);
            }
          }
        }
      }
    } catch {
      /* config not found */
    }

    return configs;
  }

  /**
   * 解析 .aitoolrc 中的 MCP 服务器配置段。
   *
   * 格式:
   *   # MCP Servers
   *   mcp_servers:
   *     filesystem: npx -y @mcp/server-filesystem /workspace
   *     postgres: npx -y @mcp/server-postgres postgresql://localhost/mydb
   */
  private parseMcpServers(content: string): Map<string, McpServerConfig> {
    const configs = new Map<string, McpServerConfig>();
    const lines = content.split("\n");
    let inMcpSection = false;

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith("# ") && /mcp/i.test(trimmed)) {
        inMcpSection = true;
        continue;
      }
      if (trimmed.startsWith("# ") && inMcpSection) {
        inMcpSection = false; // next section
        continue;
      }
      if (!inMcpSection) continue;

      const match = trimmed.match(/^mcp_servers\s*:\s*$/i);
      if (match) {
        inMcpSection = true;
        continue;
      }

      // Parse: name: command
      const kvMatch = trimmed.match(/^\s*(\S+)\s*:\s*(.+)$/);
      if (kvMatch) {
        configs.set(kvMatch[1], { command: kvMatch[2].trim() });
      }
    }

    return configs;
  }

  /**
   * 连接所有配置的 MCP 服务器。
   * 连接失败的服务器会静默跳过（打印 stderr 即可），不影响已成功的连接。
   */
  async connectAll(configs: Map<string, McpServerConfig>): Promise<string[]> {
    const connected: string[] = [];
    const connectPromises: Array<Promise<void>> = [];

    for (const [name, cfg] of configs) {
      const client = new McpClient(name, cfg.command);
      this.clients.set(name, client);
      connectPromises.push(
        client
          .connect()
          .then(() => {
            connected.push(name);
            console.error(`[MCP] ${name}: connected (${client.getServerInfo()})`);
          })
          .catch((err) => {
            console.error(`[MCP] ${name}: ${(err as Error).message}`);
          }),
      );
    }

    await Promise.allSettled(connectPromises);
    return connected;
  }

  /**
   * 获取所有已连接 MCP 服务器的代理工具定义。
   *
   * 每个 MCP 工具包装为一个 ToolRegistry 兼容的 ToolDef，
   * 工具名加 mcp_ 前缀避免冲突，描述中包含来源服务器标识。
   */
  async getProxyToolDefs(): Promise<Tool[]> {
    const toolDefs: Tool[] = [];

    for (const [serverName, client] of this.clients) {
      if (!client.isConnected()) continue;

      try {
        const tools = await client.listTools();
        for (const tool of tools) {
          toolDefs.push(this.wrapTool(client, serverName, tool));
        }
      } catch (err) {
        console.error(`[MCP] ${serverName}: list tools failed: ${(err as Error).message}`);
      }
    }

    return toolDefs;
  }

  /**
   * 将 MCP 工具包装为 ToolRegistry 兼容的 Tool。
   */
  private wrapTool(client: McpClient, serverName: string, tool: ToolDefinition): Tool {
    const toolName = PROXY_PREFIX + tool.name;
    const description = `[MCP/${serverName}] ${tool.description ?? tool.name}`;

    return {
      definition: {
        type: "function" as const,
        function: {
          name: toolName,
          description,
          parameters: {
            type: "object",
            properties: tool.inputSchema?.properties ?? {},
            required: tool.inputSchema?.required ?? [],
          } as Record<string, unknown>,
        },
      },
      riskLevel: "moderate",
      requiresApproval: false,
      handler: async (params: Record<string, unknown>) => {
        const result = await client.callTool(tool.name, params);
        if (result.isError) {
          return { success: false, error: result.content[0]?.text ?? "MCP error", output: "" };
        }
        const text = result.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("\n");
        return { success: true, output: text };
      },
    };
  }

  /**
   * 断开所有 MCP 服务器连接。
   */
  async disconnectAll(): Promise<void> {
    const disconnects = Array.from(this.clients.values()).map((c) => c.disconnect());
    await Promise.allSettled(disconnects);
    this.clients.clear();
  }

  /** 获取已连接的服务器名称列表 */
  getConnectedServers(): string[] {
    return Array.from(this.clients.entries())
      .filter(([, c]) => c.isConnected())
      .map(([n]) => n);
  }
}
