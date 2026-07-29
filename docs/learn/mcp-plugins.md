# MCP 与插件机制：Agent 怎么接入"外部能力"

> 适用读者：有 Java / Web 背景、但**没写过 Agent** 的开发者。
> 前置阅读：[agent-development.md](./agent-development.md)（先搞懂工具系统 Tool Registry 与 ReAct 循环）、[learning-guide.md](./learning-guide.md) 的 §2.3「Agent Loop」。
> 本文讲**本项目如何把"别人的工具"变成 Agent 能调的工具**——一块讲 MCP 协议接入，一块讲插件机制，最后对比「内置工具」与「外部接入」的本质区别。所有结论来自 `packages/core/src/mcp/*` 与 `packages/core/src/plugin/*` 的真实代码。

---

## 1. MCP 是什么：让 Agent 接上"外部世界"的标准协议

LLM 本身只会"说话"，真正干活靠工具（读写文件、跑命令、查数据库……）。但工具如果只能写死在代码里，Agent 就没法灵活扩展。

**MCP（Model Context Protocol）** 是 Anthropic 发起的一套开放标准，用来约定：**一个"Server"如何把自己的能力（工具 / 数据源）以统一格式暴露给"Client"（也就是 Agent）**。类比一下：

- 你写 Web 后端用 **REST / gRPC** 让前端调你的服务；
- Agent 想调"别人的能力"，就用 **MCP** 让"MCP Server"把工具暴露出来。

好处是：Agent 端只要实现一次 MCP Client，就能接上社区里任意 MCP Server（文件系统、Postgres、GitHub、浏览器……），**不用为每个工具单独写适配代码**。本项目就提供了这样一个 MCP 接入栈。

> 🔌 一句话：MCP = "Agent 的 USB 接口"。Server 是外设，Client 是插槽，协议是 USB 规范。

本项目支持的传输层是 **stdio**（通过子进程管道通信，最常见），协议报文是 **JSON-RPC 2.0**（见 `mcp-types.ts`）。协议版本号在握手时协商：

```ts
// mcp/mcp-client.ts:28
const PROTOCOL_VERSION = "2024-11-05";
```

---

## 2. 本项目的 MCP 实现：三个类的职责边界

MCP 接入由三个类分层负责，职责切得很干净：

| 类 | 文件 | 职责边界 |
|------|------|------|
| `McpTransport` | `mcp/mcp-transport.ts` | **传输层**：spawn 子进程、按 JSON-RPC 帧格式收发、请求/响应配对。不懂"工具有几个" |
| `McpClient` | `mcp/mcp-client.ts` | **协议层**：在 transport 之上做 `initialize` 握手 / `tools/list` / `tools/call`，理解 MCP 语义 |
| `McpManager` | `mcp/mcp-manager.ts` | **管理层**：从配置读 server 列表、连多个 server、把外部工具适配成项目 `Tool` 注册进 `ToolRegistry` |

### 2.1 McpTransport：只管"把字节送过去、把字节收回来"

`McpStdioTransport`（`mcp-transport.ts:28`）通过 `child_process.spawn` 启动 MCP Server 子进程，用 stdin/stdout 管道通信。消息帧格式是 `Content-Type 头 + 空行 + JSON\n`：

```ts
// mcp/mcp-transport.ts:99
const payload = JSON.stringify(req);
const frame = `Content-Type: application/json\r\n\r\n${payload}\n`;
this.proc!.stdin!.write(frame);
```

它用一个**自增 `requestId`** 把请求和响应配对（`pending: Map<id, {resolve,reject}>`），所有请求默认 30s 超时（`:83`）。收到的消息按"无 id 的 method = 服务端通知"区分分发（`:153` `dispatch`）。

> 📡 记住：transport 完全不知道 MCP 业务语义，它就是个"可靠的 JSON-RPC 邮差"。

### 2.2 McpClient：在 transport 之上讲 MCP 协议

`McpClient`（`mcp-client.ts:36`）持有 `McpStdioTransport`，提供三个协议级操作：

```ts
// mcp/mcp-client.ts:58
async connect(): Promise<void> {
  await this.transport.start(this.command);           // 启动子进程
  const response = await this.transport.request("initialize", initParams); // 握手
  ...
  this.connected = true;
}

async listTools(): Promise<ToolDefinition[]> {        // 列工具
  const response = await this.transport.request("tools/list");
  return (response.result as ListToolsResult).tools ?? [];
}

async callTool(toolName, params?): Promise<CallToolResult> {  // 调工具
  const response = await this.transport.request("tools/call", { name, arguments: params });
  ...
}
```

握手成功后缓存 `serverName` / `serverVersion`，供日志展示（`getServerInfo()` `:118`）。`callTool` 失败时不会抛异常，而是返回带 `isError: true` 的 `CallToolResult`（`mcp-client.ts:98`），让上层决定怎么处理。

> 🤝 一句话：Client 负责"按 MCP 规范发 initialize / listTools / callTool"，transport 负责"怎么发"。

### 2.3 McpManager：把多个 server 管起来并接入工具系统

`McpManager`（`mcp-manager.ts:34`）是 Web / core 实际打交道的入口，典型用法（见文件头注释）：

```ts
const manager = new McpManager();
const configs = manager.loadServerConfigs(workspacePath);  // 从配置读 server 列表
const connected = await manager.connectAll(configs);       // 连所有 server
const tools = await manager.getProxyToolDefs();            // 拿代理工具
toolRegistry.registerAll(tools);                           // 注册进工具系统
```

完整链路图：

```text
  .aitoolrc / ~/.ai-coding-tool/config.json  (mcp_servers: 名称→启动命令)
        │  loadServerConfigs()
        ▼
  ┌──────────────────────────────────────────────────────┐
  │ McpManager                                            │
  │  connectAll() ── 为每个 server new McpClient(name,cmd)│
  │       │                                               │
  │       ▼                                               │
  │  McpClient.connect() ── McpStdioTransport.start()     │
  │       │                      │ spawn 子进程 (stdio)    │
  │       ▼                      ▼                        │
  │  initialize / tools/list / tools/call  ◀── JSON-RPC   │
  │       │                                               │
  │  getProxyToolDefs() ── wrapTool() 把每个 MCP 工具      │
  │       │                    适配成项目 Tool              │
  │       ▼                                               │
  │  toolRegistry.registerAll(代理Tool[])                  │
  └──────────────────────────────────────────────────────┘
        │
        ▼
  AgentLoop → LLM 通过 function calling 发现 mcp_* 工具并调用
```

> 🧩 配置来源优先级（见 `loadServerConfigs` `:41`）：项目 `.aitoolrc` / `.cursorrules` 的 `# MCP Servers` 段 **优先**；全局 `~/.ai-coding-tool/config.json` 的 `mcpServers` 兜底（同名不覆盖项目配置）。`connectAll` 里单个 server 连接失败**静默跳过**，不影响其余（`:130` `Promise.allSettled`）。

---

## 3. 外部工具如何变成 Agent 可用工具：wrapTool

光连上 server 还不够——MCP 的 `ToolDefinition` 和本项目 `Tool` 接口长得不一样，必须适配。这一步在 `McpManager.wrapTool`（`mcp-manager.ts:182`）：

```ts
// mcp/mcp-manager.ts:182
private wrapTool(client: McpClient, serverName: string, tool: ToolDefinition): Tool {
  const toolName = PROXY_PREFIX + tool.name;   // 加 "mcp_" 前缀防冲突
  const description = `[MCP/${serverName}] ${tool.description ?? tool.name}`;
  return {
    definition: {
      type: "function",
      function: {
        name: toolName,
        description,
        parameters: {
          type: "object",
          properties: tool.inputSchema?.properties ?? {},   // 直接复用 MCP 的 JSON Schema
          required: tool.inputSchema?.required ?? [],
        },
      },
    },
    riskLevel: "moderate",          // MCP 工具默认 moderate，走 HITL 确认门
    requiresApproval: false,
    handler: async (params) => {
      const result = await client.callTool(tool.name, params);   // 转发到远端 server
      if (result.isError) return { success: false, error: result.content[0]?.text ?? "MCP error", output: "" };
      const text = result.content.filter(c => c.type === "text").map(c => c.text).join("\n");
      return { success: true, output: text };
    },
  };
}
```

要点（落到代码）：

- **`mcp_` 前缀**（`PROXY_PREFIX = "mcp_"`，`:32`）：避免外部工具名和内置工具撞车。
- **JSON Schema 直接透传**：MCP server 声明的 `inputSchema` 原样作为 LLM 的参数描述，LLM 知道怎么填参。
- **handler 是"转发器"**：Agent 调 `mcp_read_file` 时，handler 内部 `client.callTool(...)` 把请求打到远端 server，再把 `CallToolResult` 的文本块拼成 `output` 返回。
- **统一风险等级**：外部工具一律 `riskLevel: "moderate"`，意味着执行时过 HITL 确认门（见 agent-development.md §4），不会"外部工具免审"绕过安全。

> 🔄 一句话：MCP server 只负责"干"，`wrapTool` 负责"翻译成项目能懂的 Tool 接口"，`ToolRegistry` 负责"让 LLM 看得见"。

---

## 4. 插件机制：plugin-manager 与插件契约

除了 MCP，本项目还有一套更通用的**插件机制**，用来在运行时加载第三方能力（工具 / Provider / 上下文处理器 / 生命周期钩子）。

### 4.1 插件契约（plugin/types.ts）

一个插件就是一个满足 `Plugin` 接口的对象（`plugin/types.ts:34`），核心是 `manifest` 声明身份，外加一堆**可选**贡献：

```ts
// plugin/types.ts:34
export interface Plugin {
  manifest: PluginManifest;   // name / version / description / main（必填，加载时校验）
  registerTools?(): Tool[];   // 贡献工具
  registerProviders?(): Array<{ name: string; createProvider(): LLMProvider }>;  // 贡献 LLM Provider
  registerContextProcessors?(): Array<{ name: string; process(ctx): Promise<AgentContext> }>;
  onAgentStart?(ctx: AgentContext): Promise<void>;  // 生命周期钩子
  onAgentEnd?(ctx: AgentContext): Promise<void>;
}
```

`PluginManifest`（`plugin/types.ts:12`）含 `name` / `version` / `description` / `author?` / `main`（入口相对路径）。加载后登记为 `PluginRegistration`（`plugin/types.ts:54`），带 `id = name@version`、是否启用、加载时间。

### 4.2 PluginManager：加载与生命周期

`PluginManager`（`plugin-manager.ts:14`）是插件注册表，全局单例 `pluginManager`（`plugin-manager.ts:183`）。生命周期：

```text
loadPlugin(npm包名 | 本地路径)
   → 已加载同名? 直接启用返回
   → 否则 dynamic import + 校验 manifest（缺 manifest 抛错）
   → 生成 id = "name@version"，登记进 plugins Map
        │
        ▼
registerTools(registry)      → 调插件 registerTools()，注入 ToolRegistry（结果缓存复用）
registerProviders()          → 调插件 registerProviders()，实例化 Provider 映射
fireAgentStart(ctx)          → 触发所有启用的 onAgentStart 钩子（单失败不影响整体）
fireAgentEnd(ctx)            → 触发所有启用的 onAgentEnd 钩子
        │
        ▼
enablePlugin(id) / disablePlugin(id)  → 仅置 enabled 标志位
unloadPlugin(id)                        → 卸载并清理工具/Provider 贡献缓存
```

关键点（落到代码）：

- **加载**（`plugin-manager.ts:35`）：`require.resolve` 定位 → 动态 `import` → 取 `default` 或 `plugin` 导出 → 校验 `manifest`。失败抛带原因的异常。
- **工具注册去重**（`registerTools` `:84`）：每个插件**首次**才调 `registerTools()` 构建列表并缓存（`toolContributions`），之后启用状态变化直接复用；注册冲突（重名）静默跳过。
- **启用/禁用是软开关**（`enablePlugin` / `disablePlugin` `:141`）：只改 `enabled` 标志，`registerTools/registerProviders` 时跳过禁用的插件——已缓存的贡献不销毁，重新启用零成本。
- **钩子容错**（`fireAgentStart` `:125`）：单个插件抛错用 `.catch(() => {})` 吞掉，不让一个烂插件拖垮整个 Agent 启动。

> 🧷 类比：`PluginManager` 像 Spring 的 `ApplicationContext` + 插件化 `BeanFactory`——动态加载、统一注册、生命周期回调。

---

## 5. 内置工具 vs 外部接入：本质区别

本项目工具来源有三类，前两类是"外部动态接入"，最后一类是"代码写死"：

| 维度 | 内置 14 工具 | MCP 接入 | 插件接入 |
|------|------|------|------|
| 工具来自 | `createFileTools` / `createSearchTools` / `createGitTools` 等代码（见 `agent-service.ts:877`） | 外部 MCP Server 进程 | 第三方 npm 包 / 本地路径 |
| 注册时机 | **编译期写死**，随 AgentLoop 初始化一起 `registry.registerAll(...)` | **运行时**按配置 `connectAll` + `getProxyToolDefs` | **运行时** `loadPlugin` + `registerTools` |
| 工具名 | 原名（如 `write_file`） | 加 `mcp_` 前缀 | 插件自定义名 |
| 扩展方式 | 改代码、重 build | 改 `.aitoolrc` / config.json 加一行命令 | 装包 / 写插件 manifest |
| 失败影响 | 写错就编译不过 | 单 server 失败静默跳过（`:130`） | 单插件失败被 `.catch` 吞掉（`:128`） |

内置工具注册（Web 层 `agent-service.ts:877-893`）就是一行行 `registry.registerAll(createXxxTools())`，是**静态、必存在**的。而 MCP / 插件是**动态、可选**的——没有对应 server / 插件就完全没有这些工具，但不影响 Agent 启动。

> 🏗️ 架构直觉：内置工具是"出厂预装 App"，MCP/插件是"应用商店按需安装"。三者最终都进同一个 `ToolRegistry`，LLM 一视同仁地通过 function calling 发现并调用——**统一抽象层让扩展点对外透明**。

> ⚠️ 安全提示：外部接入的工具默认 `riskLevel: "moderate"`，同样要走 HITL 确认门（见 agent-development.md §4）。不要用 `destructiveOperations: true` 全局放行危险操作。

---

## 6. 关键源码地图

**MCP 接入栈（TypeScript）**：
- `packages/core/src/mcp/mcp-types.ts` —— JSON-RPC 2.0 与 MCP 协议类型（`ToolDefinition` / `CallToolResult` / `McpServerConfig` 等）
- `packages/core/src/mcp/mcp-transport.ts` —— `McpStdioTransport`：子进程 stdio + JSON-RPC 帧收发与配对（`:28`）
- `packages/core/src/mcp/mcp-client.ts` —— `McpClient`：`initialize` / `listTools` / `callTool` 协议级操作（`:58`）
- `packages/core/src/mcp/mcp-manager.ts` —— `McpManager`：配置读取 / `connectAll` / `getProxyToolDefs` / `wrapTool` 适配（`:41` / `:130` / `:160` / `:182`）

**插件机制（TypeScript）**：
- `packages/core/src/plugin/types.ts` —— `Plugin` / `PluginManifest` / `PluginRegistration` 契约（`:12` / `:34` / `:54`）
- `packages/core/src/plugin/plugin-manager.ts` —— `PluginManager`：加载 / 注册工具与 Provider / 生命周期钩子 / 启停卸（`:35` / `:84` / `:125` / `:183`）

**接入点（Web 层）**：
- `packages/web/server/src/services/agent-service.ts` —— 内置工具静态注册（`:877`）与 MCP/插件工具一起并入 `ToolRegistry` 的位置（见 `ensureInitialized` 流程）

> 对应 Java 实现在 `ai-coding-tool-java/`，结构一一对应，可对照阅读（双栈策略：TS 先跑通验证架构，Java 同步实现）。
