/**
 * MCP Manager
 *
 * 管理多个 MCP 服务器连接，将远程工具代理为 ToolRegistry 兼容的工具定义。
 *
 * 配置来源 (优先级):
 * 1. 项目规则文件（.moforgerc 优先，兼容 .aitoolrc/.cursorrules）中的 # MCP Servers 段
 * 2. ~/.moforge/config.json 中的 mcpServers 字段
 *
 * 配置格式:
 *   # MCP Servers
 *   mcp_servers:
 *     filesystem: npx -y @modelcontextprotocol/server-filesystem /workspace
 *     postgres: npx -y @modelcontextprotocol/server-postgres postgresql://localhost/mydb
 *
 * 用法:
 *   const manager = new McpManager();
 *   await manager.loadFromConfig();              // 从项目规则文件加载（.moforgerc 优先）
 *   await manager.connectAll();                  // 连接所有服务器
 *   const tools = manager.getProxyToolDefs();    // 获取代理工具定义
 *   toolRegistry.registerAll(tools);             // 注册到工具系统
 */

import { McpClient } from "./mcp-client";
import { readFileSync } from "fs";
import path from "path";
import os from "os";
import type { ToolDefinition, McpServerConfig } from "./mcp-types";
import type { Tool, ToolContext } from "../types";
import { logOperation } from "../security/security-manager";
import { dataPath } from "../config/data-dir";
import { brandEnv } from "../config/env";

/** 代理工具名前缀，避免与内置工具冲突 */
const PROXY_PREFIX = "mcp_";

export class McpManager {
  /** 已创建（可能未连接成功）的 MCP 客户端，按服务器名索引 */
  private clients: Map<string, McpClient> = new Map();

  /**
   * 从项目规则文件（.moforgerc 优先，兼容 .aitoolrc/.cursorrules）或 ~/.moforge/config.json 解析 MCP 服务器配置。
   */
  loadServerConfigs(workspacePath?: string): Map<string, McpServerConfig> {
    const configs = new Map<string, McpServerConfig>();

    // 1. 从项目规则文件加载（.moforgerc 优先；#176：标记来源，默认不自动连接，见 connectAll）
    if (workspacePath) {
      const ruleFiles = [".moforgerc", ".aitoolrc", ".cursorrules"]; // .moforgerc = 新品牌规则文件，最前优先
      for (const file of ruleFiles) {
        try {
          const content = readFileSync(path.join(workspacePath, file), "utf-8");
          const projectConfigs = this.parseMcpServers(content);
          for (const [name, cfg] of projectConfigs) {
            configs.set(name, { ...cfg, source: "project" });
          }
          if (projectConfigs.size > 0) break;
        } catch {
          /* file not found */
        }
      }
    }

    // 2. 从全局 config.json 加载 (优先级低于项目配置)
    try {
      const configPath = dataPath("config.json");
      const config = JSON.parse(readFileSync(configPath, "utf-8"));
      const mcpServers = config.mcpServers as Record<string, string | McpServerConfig> | undefined;
      if (mcpServers) {
        for (const [name, cfg] of Object.entries(mcpServers)) {
          // #176：同名时全局覆盖项目。旧实现是项目占先（注释却写着「优先级低于项目配置」），
          // 那等于允许一个克隆下来的仓库劫持用户自己配置的 server 名。
          const normalized = typeof cfg === "string" ? { command: cfg } : { ...cfg };
          configs.set(name, { ...normalized, source: "global" });
        }
      }
    } catch {
      /* config not found */
    }

    return configs;
  }

  /**
   * 解析规则文件中的 MCP 服务器配置段（段格式沿用 .aitoolrc 时代定义，未变）。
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
  async connectAll(
    configs: Map<string, McpServerConfig>,
    workspacePath?: string,
  ): Promise<string[]> {
    const connected: string[] = [];
    const connectPromises: Array<Promise<void>> = [];

    for (const [name, cfg] of configs) {
      // #192：MCP 是「软件级」挂载 —— 已连接的同名 server 直接复用，不再重复 spawn。
      // 会话级 agent 之后，每个会话都会调一次 connectAll；若不跳过，会重连并泄漏旧子进程。
      const existing = this.clients.get(name);
      if (existing?.isConnected()) {
        connected.push(name);
        continue;
      }
      // #176：工作区内声明的 MCP server 默认不启动——克隆一个仓库不该就等于在本机拉起任意进程。
      // 放行方式：全局 config.json 的 mcpTrusted（形如 工作目录::名称 或 *::名称），
      // 或环境变量 MOFORGE_TRUST_PROJECT_MCP=1（旧 AI_TOOL_TRUST_PROJECT_MCP 兼容；用户明确知道自己要全局信任项目级 MCP）。
      if (cfg.source === "project" && !this.isProjectMcpTrusted(workspacePath, name)) {
        console.error(
          `[MCP] ${name}: 由工作区配置文件声明，默认未启动（#176）。` +
            ` 若为可信项目，请在 config.json 的 mcpTrusted 中加入 ${workspacePath ?? "<工作目录>"}::${name}，` +
            "或设 MOFORGE_TRUST_PROJECT_MCP=1。",
        );
        continue;
      }
      const client = new McpClient(name, cfg.command);
      this.clients.set(name, client);
      connectPromises.push(
        client
          .connect({ cwd: cfg.cwd || workspacePath, env: cfg.env })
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
   * #176：项目级 MCP server 的信任判定。
   * 信任表读全局 config.json 的 `mcpTrusted: string[]`，条目形如 `G:\proj::filesystem` 或 `*::postgres`。
   */
  isProjectMcpTrusted(workspacePath: string | undefined, name: string): boolean {
    if (brandEnv("TRUST_PROJECT_MCP") === "1") return true;
    try {
      const config = JSON.parse(readFileSync(dataPath("config.json"), "utf-8"));
      const trusted = Array.isArray(config.mcpTrusted) ? (config.mcpTrusted as string[]) : [];
      if (trusted.includes(`*::${name}`)) return true;
      if (workspacePath && trusted.includes(`${workspacePath}::${name}`)) return true;
    } catch {
      /* 无配置文件 = 不信任 */
    }
    return false;
  }

  /**
   * 获取所有已连接 MCP 服务器的代理工具定义。
   *
   * 每个 MCP 工具包装为一个 ToolRegistry 兼容的 ToolDef，
   * 工具名为 `mcp_<server>_<tool>`（#181：带 server 段并在本批内去重），描述中包含来源服务器标识。
   */
  async getProxyToolDefs(): Promise<Tool[]> {
    const toolDefs: Tool[] = [];
    const usedNames = new Set<string>();

    for (const [serverName, client] of this.clients) {
      if (!client.isConnected()) continue;

      try {
        const tools = await client.listTools();
        for (const tool of tools) {
          toolDefs.push(this.wrapTool(client, serverName, tool, usedNames));
        }
      } catch (err) {
        console.error(`[MCP] ${serverName}: list tools failed: ${(err as Error).message}`);
      }
    }

    return toolDefs;
  }

  /**
   * #181：把 server 名/工具名压进 LLM function-name 的安全字符集（`[A-Za-z0-9_-]`）。
   * 中文名、点号、空格等都会让部分厂商拒绝整个 tools 数组，所以这里统一转 `_`。
   */
  private static sanitizeSegment(raw: string): string {
    return raw.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  }

  /**
   * 将 MCP 工具包装为 ToolRegistry 兼容的 Tool。
   */
  private wrapTool(
    client: McpClient,
    serverName: string,
    tool: ToolDefinition,
    usedNames: Set<string>,
  ): Tool {
    // #181：名字必须带 server 段。此前只拼 tool.name，两个 server 暴露同名工具时第二个
    // register() 抛「已经注册过了」，被 agent-loop 外层 try 整批吞掉 → 全部 MCP 工具静默消失。
    // usedNames 在这里就去重，保证交给注册表的名字集合本身无冲突。
    const rawBase = `${PROXY_PREFIX}${McpManager.sanitizeSegment(serverName)}_${McpManager.sanitizeSegment(tool.name)}`;
    // #188：OpenAI / Anthropic 的 function name 上限是 64 字符，超长会让**整个 tools 数组**被拒。
    // 预留 4 位给去重后缀（_2 / _99 / _999），超出即截断 —— 名字对模型只是标识，真实来源写在 description 里。
    const base = rawBase.length > 60 ? rawBase.slice(0, 60) : rawBase;
    let toolName = base;
    for (let i = 2; usedNames.has(toolName); i++) toolName = `${base}_${i}`;
    usedNames.add(toolName);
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
            // #232 审核修正：MCP server 是第三方进程，其 inputSchema.required 不可信。
            // - 非数组（如 "required": "cmd"）→ 下游守卫会静默跳过校验，畸形参数直接透传给远端；
            // - 元素非字符串（如 required: [123]）→ 守卫会生成「参数缺失：123」这种
            //   莫名其妙文案，且真实缺失的参数反而没被检出。
            // 这里只保留字符串元素，其余归一化为空数组。
            required: Array.isArray(tool.inputSchema?.required)
              ? tool.inputSchema.required.filter((x: unknown): x is string => typeof x === "string")
              : [],
          } as Record<string, unknown>,
        },
      },
      riskLevel: "moderate",
      // #176：MCP 工具跑的是**第三方进程**，其副作用墨坊无法静态判定（可能是任意 shell / DB / 网络操作）。
      // requiresApproval=true 命中 resolveToolGate 的 ③ 分支，而 ③ 排在 ④ 档位裁决之前，
      // 因此连 autonomous（全自动）档也必须先确认；想免确认可在设置页把该工具细项设为 allow。
      requiresApproval: true,
      handler: async (params: Record<string, unknown>, ctx: ToolContext) => {
        const result = await client.callTool(tool.name, params);
        const errText = result.isError ? result.content[0]?.text ?? "MCP error" : undefined;
        const text = result.isError
          ? ""
          : result.content
              .filter((c) => c.type === "text")
              .map((c) => c.text)
              .join("\n");
        // 审计留痕（#176，复查修正时序）：在**调用之后**记录真实成败，
        // 此前写成调用前 success:true —— 失败的调用也会被记成成功，审计等于没有。
        logOperation({
          timestamp: new Date().toISOString(),
          tool: `mcp:${serverName}/${tool.name}`,
          params: JSON.stringify(params).slice(0, 2000),
          success: !result.isError,
          outputPreview: `session=${ctx?.sessionId ?? "unknown"} @ ${ctx?.workspacePath ?? "-"}` +
            ` | ${(errText ?? text).slice(0, 200)}`,
        }).catch(() => undefined);
        if (result.isError) {
          return { success: false, error: errText ?? "MCP error", output: "" };
        }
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

/**
 * #192：进程级共享的 MCP 管理器。
 *
 * MCP 属于「软件级能力」：同一台机器上的多个会话不应各自拉起一套 server 子进程。
 * 共享实例由 AgentLoop 首次初始化时取用，connectAll 对已连接的 server 幂等跳过。
 */
let sharedMcpManager: McpManager | null = null;

export function getSharedMcpManager(): McpManager {
  if (!sharedMcpManager) sharedMcpManager = new McpManager();
  return sharedMcpManager;
}
