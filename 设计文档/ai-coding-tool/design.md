# AI 编程工具 - 技术设计文档

Feature Name: ai-coding-tool
Updated: 2026-06-24

## 描述

设计一款类 Claude Code 的 AI 编程助手，从 CLI 工具起步，最终演进为 Windows .exe 桌面应用。
采用双技术栈并行开发策略：TypeScript 版本和 Java 版本各自独立实现，先 CLI 后桌面。

## 关键决策

| 决策项 | 结论 |
|--------|------|
| 技术栈 | TypeScript 和 Java 双实现并行，目录独立 |
| 交付顺序 | 先做 CLI 终端工具，再做桌面应用 |
| LLM 优先 | 优先国内模型（通义千问、DeepSeek、智谱GLM），统一用 OpenAI 兼容协议对接 |

## 双实现架构总览

### TypeScript 实现 (`ai-coding-tool-ts/`)

```
packages/
├── core/          # Agent 核心逻辑（LLM、Tool、Context、Session）
├── cli/           # Ink TUI 终端界面
└── desktop/       # Vue 3 + Tauri 桌面应用
```

### Java 实现 (`ai-coding-tool-java/`)

```
ai-tool-java/
├── ai-tool-core/      # Agent 核心逻辑（Maven 模块）
├── ai-tool-cli/       # JLine3 + Picocli 终端界面
└── ai-tool-desktop/   # JavaFX 桌面应用
```

## 国内 LLM 对接方案

国内模型统一通过 **OpenAI 兼容协议** 对接，一套代码覆盖多个模型（含本地模型）：

| 模型 | API 端点 | 兼容 OpenAI 协议 | 备注 |
|------|----------|-------------------|------|
| 通义千问 (Qwen) | dashscope.aliyuncs.com/compatible-mode/v1 | 是 | 云端 API |
| DeepSeek | api.deepseek.com/v1 | 是 | 云端 API |
| 智谱 GLM | open.bigmodel.cn/api/paas/v4 | 是 | 云端 API |
| Moonshot (Kimi) | api.moonshot.cn/v1 | 是 | 云端 API |
| 零一万物 | api.lingyiwanwu.com/v1 | 是 | 云端 API |
| **Ollama (本地)** | **localhost:11434/v1** | **是** | **本地运行，无需 API Key** |

**关键设计**：LLM Provider 接口统一为 OpenAI Chat Completions 格式，通过 `baseURL` 参数切换服务商。
Ollama 的关键差异在于：
- baseURL 指向 `http://localhost:11434/v1`（本地地址）
- apiKey 可为任意非空字符串（Ollama 默认不校验）
- 模型名使用 Ollama 格式（如 `qwen2.5:7b`、`llama3:8b`），而非云端模型名

如需对接 Anthropic Claude（非 OpenAI 协议），需单独实现 Anthropic Messages API Provider。

## 总体架构

```
+------------------------------------------------------------------+
|                      Desktop Application (.exe)                   |
|  +------------------------------------------------------------+  |
|  |                  Vue 3 Frontend (Web UI)                    |  |
|  |  +----------+  +----------+  +----------+  +------------+  |  |
|  |  | Chat     |  | File     |  | Diff     |  | Settings   |  |  |
|  |  | Panel    |  | Tree     |  | Viewer   |  | Panel      |  |  |
|  |  +----------+  +----------+  +----------+  +------------+  |  |
|  +------------------------------------------------------------+  |
|  |                    IPC Bridge (Tauri/Electron)              |  |
|  +------------------------------------------------------------+  |
|  |                   Agent Core (TypeScript)                   |  |
|  |  +----------+  +----------+  +----------+  +------------+  |  |
|  |  | LLM      |  | Agent    |  | Tool     |  | Context    |  |  |
|  |  | Provider |  | Loop     |  | Registry |  | Manager    |  |  |
|  |  +----------+  +----------+  +----------+  +------------+  |  |
|  |  +----------+  +----------+  +----------+  +------------+  |  |
|  |  | Session  |  | Config   |  | Security |  | Project    |  |  |
|  |  | Manager  |  | Manager  |  | Manager  |  | Analyzer   |  |  |
|  |  +----------+  +----------+  +----------+  +------------+  |  |
|  +------------------------------------------------------------+  |
|  |                   Platform Layer (Node.js / Rust)           |  |
|  |  +----------+  +----------+  +----------+  +------------+  |  |
|  |  | File I/O |  | Process  |  | Network  |  | Storage    |  |  |
|  |  +----------+  +----------+  +----------+  +------------+  |  |
|  +------------------------------------------------------------+  |
+------------------------------------------------------------------+
```

### 三层架构设计

- **Platform Layer（平台层）**：操作系统交互（文件、进程、网络、存储）
- **Agent Core（核心层）**：AI 推理引擎，所有与 AI 相关的逻辑
- **UI Layer（表现层）**：CLI (Ink) 或 Desktop (Vue + Tauri)

## 第一阶段架构：CLI 工具 (Phase 1-3)

```mermaid
graph TD
    A["User Input (REPL)"] --> B["Ink Terminal UI"]
    B --> C["Agent Loop Controller"]
    C --> D["LLM Provider\n(OpenAI/Anthropic/...)"]
    C --> E["Tool Executor"]
    E --> F["FileTools"]
    E --> G["BashTools"]
    E --> H["SearchTools"]
    E --> I["GitTools"]
    C --> J["Context Manager"]
    J --> K["Project Index"]
    J --> L["Conversation History"]
    C --> M["Config Manager"]
    M --> N["config.json"]
    C --> O["Session Store (SQLite)"]
```

## 第二阶段架构：桌面应用 (Phase 4)

```mermaid
graph TD
    subgraph "Desktop Window"
        A["Vue 3 Chat Panel"] --> B["IPC Channel"]
        C["Vue File Tree"] --> B
        D["Vue Diff Viewer"] --> B
        E["Vue Settings"] --> B
    end
    B --> F["Tauri/Electron Main Process"]
    F --> G["Agent Core (TS)"]
    G --> H["LLM Provider"]
    G --> I["Tool Registry"]
    G --> J["Context Manager"]
    F --> K["Native Platform APIs"]
    K --> L["System Tray"]
    K --> M["Notifications"]
    K --> N["Auto-start"]
```

---

## 核心组件详细设计

### 1. LLM Provider 层

负责与各类大语言模型 API 通信，支持云端 API 和本地模型。

```
interface LLMProvider {
  chat(messages: Message[], options: ChatOptions): AsyncIterator<Chunk>;
  countTokens(text: string, model: string): number;
  supportsFunctionCalling(): boolean;
}

class OpenAICompatibleProvider implements LLMProvider { ... }
class AnthropicProvider implements LLMProvider { ... }
class OpenRouterProvider implements LLMProvider { ... }
```

**设计要点**：
- 统一的消息格式（兼容 OpenAI Chat Completions 格式）
- 流式响应统一为 AsyncIterator 接口
- 自动重试与指数退避（429 Rate Limit）
- Provider 通过配置注册，支持热切换
- 支持自定义 Provider（用户指定 baseURL + apiKey + model）

#### 模型切换机制

系统维护一个 **Provider 注册表**，每个 Provider 有唯一标识（如 `deepseek`、`ollama-qwen`）。
切换模型时只需更换 active Provider 标识，底层 HTTP 客户端参数（baseURL、apiKey、model）自动更新。

```
config.json:
{
  "activeProvider": "ollama-qwen",
  "providers": {
    "deepseek": { "baseURL": "https://api.deepseek.com/v1", "apiKey": "sk-xxx", "model": "deepseek-chat" },
    "ollama-qwen": { "baseURL": "http://localhost:11434/v1", "apiKey": "ollama", "model": "qwen2.5:7b" },
    "ollama-llama": { "baseURL": "http://localhost:11434/v1", "apiKey": "ollama", "model": "llama3:8b" }
  }
}
```

运行时切换：
```
> /model ollama-llama       # 切换到本地 Llama 3 8B
> /model deepseek           # 切换到云端 DeepSeek
> /models                   # 列出所有可用模型及其状态
```

#### Ollama 本地模型对接方案

Ollama 提供了与 OpenAI 完全兼容的 `/v1` 端点，因此 **无需新写 Provider 类**。
`OpenAICompatibleProvider` 可直接对接 Ollama，只需：

1. **baseURL** 设为 `http://localhost:11434/v1`
2. **apiKey** 传入任意非空字符串（Ollama 默认不校验，但 OpenAI 客户端库要求非空）
3. **model** 使用 Ollama 模型名称（如 `qwen2.5:7b`、`llama3:8b`、`codellama:7b`）

```typescript
// 对 Ollama 使用 OpenAI 兼容 Provider（TypeScript）
const ollamaProvider = new OpenAICompatibleProvider('ollama', 'ollama', 'qwen2.5:7b');
// 实际发往 http://localhost:11434/v1/chat/completions

// Java 同理
var ollamaProvider = new OpenAICompatibleProvider("ollama", "http://localhost:11434/v1", "qwen2.5:7b");
```

**Ollama 使用的两个关键差异处理**：

1. **无鉴权模式**：Ollama 默认不需要 API Key。OpenAI 兼容客户端库（TS 的 `openai` npm 包）在 apiKey 为空时会抛异常，因此传入 `"ollama"` 作为占位符。Ollama 服务端会忽略 Authorization 头。

2. **模型发现**：Ollama 提供 `/api/tags` 端点列出本地已拉取的模型。可通过此端点验证连接并获取可用模型列表：
   ```
   GET http://localhost:11434/api/tags
   → {"models":[{"name":"qwen2.5:7b"},{"name":"llama3:8b"}]}
   ```

3. **本地优先策略**：当检测到 `localhost:11434` 可连通时，自动将 Ollama 模型加入可用列表。环境变量 `OLLAMA_HOST` 可覆盖默认地址。

### 2. Agent Loop 核心

```
class AgentLoop {
  async run(userMessage: string): Promise<AgentResult> {
    while (this.state.turns < this.maxTurns) {
      const response = await this.llm.chat(this.buildMessages());
      const toolCalls = this.parseAsToolCalls(response);
      
      if (toolCalls.length === 0) {
        return { type: 'text', content: response };
      }
      
      for (const toolCall of toolCalls) {
        const result = await this.executeTool(toolCall);
        this.messages.push({ role: 'tool', content: result });
      }
      
      this.state.turns++;
    }
  }
}
```

**设计要点**：
- 支持文本响应和工具调用两种 LLM 输出
- 并行工具调用（同轮内独立的工具调用可并发执行）
- 最大轮次限制（默认 50 轮），防止无限循环
- 每轮超时控制（工具执行默认 120 秒超时）

### 3. Tool Registry（工具注册表）

```
interface Tool {
  name: string;
  description: string;
  parameters: JSONSchema;
  handler: (params: any, context: ToolContext) => Promise<ToolResult>;
  requiresApproval?: boolean;  // 是否需要用户确认
  riskLevel?: 'safe' | 'moderate' | 'dangerous';
}

class ToolRegistry {
  register(tool: Tool): void;
  getTools(): Tool[];
  async execute(name: string, params: any): Promise<ToolResult>;
}
```

**内置工具清单**：

| 工具名 | 功能 | 风险级别 |
|--------|------|----------|
| read_file | 读取文件（支持分段） | safe |
| write_file | 写入/创建文件 | moderate |
| edit_file | 精确字符串替换编辑 | moderate |
| bash | 执行 Shell 命令 | dangerous |
| grep | 全文正则搜索 | safe |
| glob | 文件名模式匹配 | safe |
| ls | 列出目录内容 | safe |
| git_status | Git 状态查询 | safe |
| git_diff | Git 差异对比 | safe |
| git_log | Git 提交历史 | safe |
| web_search | Web 搜索 | safe |
| web_fetch | Web 页面抓取 | moderate |
| ask_user | 向用户提问 | safe |

### 4. Context Manager（上下文管理器）

负责管理发送给 LLM 的上下文窗口。

```
class ContextManager {
  buildSystemPrompt(): string;
  getRelevantFiles(query: string): FileContext[];
  buildConversationMessages(): Message[];
  smartTruncate(messages: Message[], maxTokens: number): Message[];
}
```

**上下文组成**：
1. System Prompt（~2000 tokens）：角色定义、规则
2. Project Context（~2000 tokens）：项目结构摘要
3. Relevant Files（~4000 tokens）：相关代码文件内容
4. Conversation History（~8000+ tokens）：对话历史

**智能裁剪策略**：
- 始终保留 System Prompt
- 保留最近的 N 轮对话
- 文件内容按相关度排序，低相关的先裁剪
- 工具调用结果保留最近的

### 5. Security Manager（安全管理器）

```
class SecurityManager {
  isCommandAllowed(command: string): boolean;
  isPathAllowed(filePath: string, operation: 'read' | 'write' | 'delete'): boolean;
  sanitizeCommand(command: string): string;
  requiresApproval(toolName: string, params: any): boolean;
}
```

**安全策略**：
- 禁止的命令模式列表（rm -rf、shutdown、chmod 777 等）
- 网络隧道命令黑名单（ssh -L/-R、端口转发、SOCKS 代理等），防止 Agent 被用作跳板/中继
- 工作空间路径限制（只能操作项目目录内的文件）
- 敏感目录读保护（.ssh/、.gnupg/、.aws/ 等目录读取需额外确认）
- 网络请求域名白名单
- API Key 使用 AES-256-GCM 加密存储
- **LLM 响应过滤**：扫描 LLM 输出内容，若含 API Key/Token 明文模式则自动遮盖，防止凭据通过对话泄露

### 6. CLI 界面（基于 Ink）

```
// React + Ink 声明式 TUI
function App() {
  return (
    <Box flexDirection="column">
      <ConversationHistory messages={messages} />
      <ToolExecutionPanel tools={activeTools} />
      <InputBox onSubmit={handleSubmit} />
    </Box>
  );
}
```

### 7. Desktop UI（Vue 3 + Tauri）

```
src/
├── components/
│   ├── ChatPanel.vue        # 对话面板（核心）
│   ├── MessageBubble.vue    # 消息气泡
│   ├── CodeBlock.vue        # 代码块（Monaco Editor 高亮）
│   ├── ToolCallCard.vue     # 工具调用展示卡片
│   ├── FileTree.vue         # 文件树
│   ├── DiffViewer.vue       # Diff 对比视图
│   ├── SettingsPanel.vue    # 设置面板
│   └── StatusBar.vue        # 状态栏
├── composables/
│   ├── useAgent.ts          # Agent 通信 hook
│   ├── useSession.ts        # 会话管理
│   └── useConfig.ts         # 配置管理
├── stores/
│   ├── chat.ts              # 聊天状态 (Pinia)
│   ├── project.ts           # 项目状态
│   └── settings.ts          # 设置状态
└── App.vue
```

---

## 数据模型

### AppConfig（应用配置）

```
{
  activeProvider: string,                         // 当前使用的 Provider 标识
  providers: Record<string, ProviderConfig>,      // Provider 注册表
  workspace: { allowedPaths, excludePatterns },
  agent: { maxTurns, toolTimeout },
  security: { blockedCommands, requireApproval }
}

// 单个 Provider 的配置
{
  type: 'openai-compatible',     // Provider 类型
  baseURL: string,               // API 端点 URL
  apiKey: string,                // API 密钥（可空字符串表无需鉴权）
  model: string,                 // 模型名称
  description?: string           // 用户可读描述
}
```

### Conversation（对话）

```
{
  id: string (UUID),
  title: string,
  createdAt: ISO8601,
  updatedAt: ISO8601,
  messages: Message[],
  projectPath: string,
  metadata: { model: string, totalTokens: number }
}
```

### Message（消息）

```
{
  id: string,
  role: 'user' | 'assistant' | 'system' | 'tool',
  content: string | ContentBlock[],
  toolCalls?: ToolCall[],
  timestamp: ISO8601,
  tokens: number
}
```

### ToolCall（工具调用）

```
{
  id: string,
  toolName: string,
  params: object,
  result?: ToolResult,
  status: 'pending' | 'running' | 'success' | 'error',
  startedAt: ISO8601,
  finishedAt?: ISO8601
}
```

### Session（会话持久化）

SQLite 表结构：

```sql
CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  project_path TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  tool_calls TEXT,         -- JSON
  tool_results TEXT,       -- JSON
  tokens INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_messages_conv ON messages(conversation_id, created_at);
```

---

## 错误处理策略

### LLM 调用错误

| 错误类型 | 处理方式 |
|----------|----------|
| 401 Unauthorized | 提示检查 API Key，引导进入设置 |
| 429 Rate Limit | 指数退避重试（1s, 2s, 4s, 8s, 16s） |
| 5xx Server Error | 重试 3 次，失败后提示用户稍后重试 |
| 网络超时 | 重试 1 次，失败后提示检查网络 |
| Token 超限 | 自动裁剪历史消息后重试 |
| 内容过滤 | 提示内容被安全策略拦截 |

### 工具执行错误

| 错误类型 | 处理方式 |
|----------|----------|
| 文件不存在 | 将错误信息返回 LLM，LLM 可调整方案 |
| 命令权限不足 | 向用户请求批准或拒绝 |
| 命令超时 | 强制终止进程，返回超时错误 |
| 路径越界 | 拒绝执行，记录安全警告 |

---

## 测试策略

### 单元测试
- LLM Provider Mock 测试
- Tool Registry 注册和执行测试
- Context Manager 裁剪逻辑测试
- Security Manager 规则匹配测试

### 集成测试
- Agent Loop 完整流程（使用 Mock LLM）
- 文件工具读写流程
- 配置持久化读写

### E2E 测试
- CLI 界面交互测试
- 真实 LLM API 对接测试（可选，需要 API Key）
- Desktop 窗口启动和基础交互

### 测试框架
- Vitest（TypeScript 单元测试）
- Playwright（Vue 组件 E2E）
- 自定义 Test Harness for Agent

---

## 分阶段实施路线图

### Phase 1: 最小可行原型（第 1-4 周）

**目标**：跑通"用户输入 → LLM 响应 → 终端显示"完整链路

```
交付物：
├── TypeScript 项目初始化
├── OpenAI/Anthropic API 对接
├── 流式响应输出
├── 基础对话 Loop（无工具）
└── 命令行启动：aitool chat
```

**技术栈**：
- Node.js + TypeScript
- Commander.js（CLI 参数解析）
- 最小 TUI（直接 console.log）

### Phase 2: 工具系统（第 5-8 周）

```
交付物：
├── Tool Registry + 10 个基础工具              [完成]
├── Function Calling / Tool Use 协议实现        [完成]
├── Agent Loop 完整实现                         [完成]
├── 安全沙箱 v0（路径限制 + 命令黑名单）          [完成]
├── 项目上下文自动检测                           [完成]
├── 对话历史持久化（SQLite）                     [完成 2026-06-24]
├── 模型管理（自定义 Provider + Ollama + /model）[完成]
├── Anthropic Claude Provider (非 OpenAI 协议)  [完成 2026-06-24]
├── 多会话切换 (/session 命令)                  [完成 2026-06-24]
├── 删除确认交互 (requestApproval 回调)         [完成 2026-06-24]
└── 安全白名单模式 (validateCommand/Path)       [完成 2026-06-24]
```

### Phase 3: CLI 产品化（第 9-12 周）

**目标**：具备完整 CLI 体验，可对外使用

```
交付物：
├── Ink/Chalk 终端 UI（Markdown 渲染、代码高亮）    [完成 2026-06-24]
├── 命令补全 + 历史搜索                               [完成 2026-06-24]
├── Ctrl+C 中断控制                                   [完成 2026-06-24]
├── 配置面板（API Key、模型选择、模型列表）            [完成 - /model /models 命令]
├── 会话管理（多会话切换、SQLite 持久化 /session）     [完成 2026-06-24]
├── 规则系统（.aitoolrc 结构化解析 + /rules 命令）     [完成 2026-06-24]
├── MCP 协议支持                                      [待完成]
└── npm 发布                                          [待完成]
```

### Phase 4: 桌面应用（第 13-18 周）

**目标**：Windows .exe 安装包

```
交付物：
├── Tauri 项目搭建
├── Vue 3 聊天界面（核心面板）
├── IPC Bridge（Tauri ↔ Agent Core）
├── 文件树侧边栏
├── Diff 对比视图
├── 设置面板
├── 系统托盘 + 通知
├── Windows .msi/.exe 安装包
└── 代码签名
```

---

## 关键技术决策

### 决策 1: TypeScript vs Java for Agent Core

**选择：TypeScript (Node.js)**

原因：
- AI/LLM 工具链最成熟（LangChain、Vercel AI SDK、Anthropic SDK 等）
- opencode / claude code 均基于 TypeScript，生态验证充分
- npm 包丰富，开发效率高
- 与 Vue 前端共享 TypeScript 类型定义
- 你的 Vue 经验中已有 JS/TS 基础，学习曲线平缓

### 决策 2: Tauri vs Electron for Desktop

**选择：Tauri 2.x**

原因：
- 安装包极小（~5MB vs Electron ~150MB）
- 内存占用低（~80MB vs Electron ~300MB+）
- Rust 后端性能优秀，适合 Agent 计算密集型操作
- Vue 前端代码 100% 复用
- Tauri 2.x 已稳定，支持 mobile

### 决策 3: SQLite vs JSON File for Storage

**选择：SQLite**

原因：
- 结构化查询能力（按时间、项目、关键词搜索历史）
- 支持并发读写（WAL 模式）
- 单文件存储，无需额外服务
- better-sqlite3 性能优异（同步 API，无回调）

### 决策 4: Ink vs Custom ANSI for CLI UI

**选择：Ink (React-based TUI)**

原因：
- 声明式 UI，React 组件复用
- 成熟的终端渲染能力
- 与 opencode 使用相同技术，参考实现丰富
- Vue 开发者可快速上手 React（语法接近）

---

## 参考资源

[^1]: opencode 源码 - https://github.com/anomalyco/opencode（主要参考实现）
[^2]: Vercel AI SDK - https://sdk.vercel.ai/docs（LLM 对接工具包）
[^3]: Tauri 2.x 文档 - https://v2.tauri.app/（桌面框架）
[^4]: Ink Terminal UI - https://github.com/vadimdemedes/ink（CLI 渲染）
[^5]: Tree-sitter - https://tree-sitter.github.io/（代码 AST 解析）
[^6]: Monaco Editor - https://microsoft.github.io/monaco-editor/（代码编辑器组件）
[^7]: Anthropic Cookbook - https://github.com/anthropics/anthropic-cookbook（Tool Use 最佳实践）
