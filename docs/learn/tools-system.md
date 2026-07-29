# 工具系统（Tool System）：Agent 的「手」

> 本文讲什么：LLM 自己不能动文件、跑命令，只能「说」我要调哪个工具。本项目用一套 **Tool Registry** 把「工具定义 → LLM 发现 → 执行 → 风险门控」串起来。读完你能看懂 14+ 个内置工具长什么样、按什么类别划分、执行链路怎么走、以及 `safe/risky/dangerous` 三档风险如何决定「要不要人确认」。
>
> 前置阅读：
> - [/learn/learning-guide](./learning-guide.md) 的 §3「工具与 Function Calling」
> - [/learn/agent-development](./agent-development.md) 的 §3、§4（工具三要素 + HITL 工具门）
> - [/learn/llm-provider](./llm-provider.md) 的 §7（Function Calling 怎么把 tool_calls 传进来）

---

## 1. Tool 接口三要素

每个工具都是 `Tool` 类型（`packages/core/src/types/tool.ts:18`）：

```ts
// types/tool.ts:18-23
export interface Tool {
  definition: ToolDefinition;          // ① 名字 + 描述 + 参数 JSON Schema
  riskLevel: RiskLevel;                // ② 风险等级
  requiresApproval: boolean;           // ②' 是否强制要求人工确认
  handler: (params: Record<string, unknown>, context: ToolContext) => Promise<ToolResult>; // ③ 真正干活
}
```

| 要素 | 字段 | 作用 |
|------|------|------|
| ① 定义 | `definition` | `name` + `description` + `parameters`（JSON Schema），**直接暴露给 LLM**，决定它「知不知道、会不会调」 |
| ② 风险 | `riskLevel` / `requiresApproval` | 参与 HITL 工具门决策，`dangerous` 必确认 |
| ③ 执行 | `handler(params, context)` | 真实副作用代码，返回 `{ success, output, error? }` |

`ToolDefinition` 就是 OpenAI Function Calling 的格式（`types/tool.ts:7`）：

```ts
export interface ToolDefinition {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown>; /* JSON Schema */ };
}
```

> 💡 一句话记住：`definition` 是说给 LLM 听的（「我能干啥、参数长啥样」），`handler` 是真正执行副作用的代码，二者通过 `name` 关联。

---

## 2. 内置工具清单（按类别）

项目启动时通过一组 `create*()` 工厂 + 单例 `bashTool` 注册进 `ToolRegistry`（见 `index.ts:32-43` 的导出）。下表为当前代码的**实际工具**（不止 14 个——早期设计文档的「14」是计划数，以源码为准）：

| 类别 | 工具名 | 用途 | riskLevel |
|------|--------|------|-----------|
| **file** | `read_file` | 读文件（支持分段/行号） | safe |
| | `write_file` | 创建/覆盖写文件 | safe |
| | `edit_file` | 精确字符串替换（最安全编辑） | safe |
| | `list_files` | 列目录 | safe |
| | `delete_file` | 删文件（**不可逆**） | dangerous |
| **search** | `grep` | 正则全文搜索 | safe |
| | `glob` | 文件名通配匹配 | safe |
| **git** | `git_status` / `git_diff` / `git_log` | 状态/差异/历史 | safe |
| | `git_commit` | 提交（需确认） | dangerous |
| **git (extended)** | `git_branch` | 分支管理 list/create/switch | moderate |
| | `git_push` | 推送/建 MR（需确认） | dangerous |
| **web** | `web_fetch` | 抓取网页内容 | moderate |
| | `web_search` | 联网搜索 | safe |
| **process/project** | `background_terminal` | 后台终端 | moderate |
| | `process_kill` / `process_list` | 进程管理 | moderate / safe |
| | `build` / `install_deps` | 构建 / 装依赖 | moderate |
| | `test` / `lint` / `typecheck` | 测试 / 静态检查 | safe |
| | `project_detect` | 探测项目类型 | safe |
| **task** | `task_create` / `task_update` | 会话内待办管理 | safe |
| **codegen** | `apply_patch` | 应用补丁 | moderate |
| | `write_files` | 批量写多文件 | moderate |
| **browser/image** | `browser_extract` | 抽取网页结构化内容 | moderate |
| | `image_info` / `image_describe` | 图片元信息 / 多模态描述 | moderate |
| **bash** | `bash` | 执行 Shell 命令（**条件注册**：默认开，企业策略可关） | moderate |
| **RAG（动态注册）** | `rag_search` | 语义代码搜索 | safe |
| | `rag_index` | 建向量索引 | safe |
| **utility** | `env_check` / `preview` | 环境检查 / 预览 | safe |

> ⚠️ `rag_search` / `rag_index` 不是启动时注册的，而是 `AgentLoop.ensureInitialized()` 里**探测到 `ragService` 才动态 `register`**（`agent-loop.ts:282-290`）。MCP 工具同理在 `:264-279` 连接后代理注册。

---

## 3. 工具执行流程：ToolRegistry

`ToolRegistry`（`tools/tool-registry.ts`）是「注册表模式」——启动注册、运行期按名查找执行，类比 Java 的 `ServiceLoader` / Spring Bean 容器。

核心执行方法（`tool-registry.ts:78`）：

```ts
// tools/tool-registry.ts:78-105 (节选)
async execute(name, params, context): Promise<ToolResult> {
  const tool = this.tools.get(name);
  if (!tool) return { success: false, output: "", error: `未知工具: "${name}"...` };
  try {
    return await tool.handler(params, context);   // 真正调 handler
  } catch (error) {
    return { success: false, output: "", error: `工具 "${name}" 执行失败: ${errMsg}` };
  }
}
```

调用链（以 `run()` 直接模式为例）：

```
LLM 返回 tool_calls
   │  (agent-loop.ts:691 逐个取出)
   ▼
gateToolExecution(name, params, normalizedLevel, needsApprove)   ← HITL 工具门（§4）
   │  放行?
   ▼
executeWithTimeout(name, params)                                 ← 带超时包装
   │  Promise.race(toolRegistry.execute(...), 超时 reject)
   ▼
toolRegistry.execute(name, params, context)                     ← 按名查 handler
   │
   ▼
handler(params, context)  →  ToolResult { success, output, error? }
   │
   ▼
结果塞回 messages（role:"tool"），LLM 下一轮看到继续推理
```

`context`（`types/tool.ts:25`）是 handler 的「运行环境」：

```ts
export interface ToolContext {
  workspacePath: string;   // 所有文件/命令工具的 cwd 根目录，路径越界会被拒
  sessionId: string;       // 当前会话 ID
  provider?: LLMProvider;  // 供 image_describe 等多模态工具再调 LLM
  model?: string;
  onFileChanged?: (path, op, old, new) => void;  // 写/改/删后回调，生成 Inline Diff
}
```

> 💡 `workspacePath` 是整个工具系统的「安全根系」：文件工具用 `resolveSafePath()` 校验不越界（`file-tools.ts:36`），bash 工具 `spawn` 时 `cwd: context.workspacePath`（`bash-tool.ts:254`）。Agent 只能在项目目录里折腾。

---

## 4. 风险三档：safe / risky / dangerous

`RiskLevel` 类型（`types/tool.ts:16`）原本是三值：`"safe" | "moderate" | "dangerous"`。但 `AgentLoop` 在工具门里把 `moderate` **归一化为 `risky`**，对外统一成三档 `safe | risky | dangerous`：

```ts
// agent-loop.ts:708-709 (run 直接模式) —— runStepReAct 同款在 :1931
const normalizedLevel: "safe" | "risky" | "dangerous" =
  safeLevel === "moderate" ? "risky" : (safeLevel as "safe" | "risky" | "dangerous");
```

为什么多此一举？因为早期 `RiskLevel` 用的是 `moderate`，而步骤级安全判定用的是 `risky`——两套命名会让工具门到处写 `if (lv==='moderate'||lv==='risky')` 分支。归一后只认 `safe|risky|dangerous` 三档，逻辑清爽（源码注释称这是「§4.8.3 类型统一方向」）。

| 归一后档位 | 来源 riskLevel | 含义 | HITL 门如何处理 |
|-----------|----------------|------|----------------|
| `safe` | safe | 无副作用（读、搜、列目录） | 默认直接放行（除非 `supervision='full'`） |
| `risky` | moderate 归一 | 需留意（写文件、跑构建、联网） | `supervision='risky-only'`/`'full'` 时确认 |
| `dangerous` | dangerous | 高危不可逆（删文件、git push/commit） | **硬底线，无论如何必确认** |

工具门 `gateToolExecution()`（`agent-loop.ts:1177`）决策逻辑：

```ts
// agent-loop.ts:1189-1193
const needsToolConfirm =
  this.supervision === "full" ||
  normalizedLevel === "dangerous" ||
  needsApprove ||
  (this.supervision === "risky-only" && normalizedLevel === "risky");
```

即：

- `supervision='full'`：每个工具都确认；
- `supervision='risky-only'`：仅 risky/dangerous 确认；
- `supervision='step'`（默认）：靠 `executePlan` 的步骤级中断承担，工具门主要拦 dangerous；
- `dangerous`：**永远确认**，且「记住此授权」对 dangerous 无效（`agent-loop.ts:1188` `trustable = normalizedLevel !== "dangerous"`）。

> ⚠️ `requiresApproval: true` 的工具（如 `delete_file`、`git_commit`、`git_push`）无论风险档位都强制确认——这是工具自己声明的「硬要求」，叠加在归一档位之上。

拒绝时门内部回填一条「工具失败」消息 + `yield tool_end`，返回 `false`，调用方 `if (!proceed) continue` 跳过该调用，LLM 下一轮看到「用户拒绝了」换思路（记忆回流，见 agent-development.md §4.2）。

---

## 5. 工具如何被 LLM 发现

LLM 不会「自动知道」有哪些工具。链路是：

1. `ToolRegistry.getDefinitions()`（`tool-registry.ts:59`）把所有 `tool.definition` 抽成 `ToolDefinition[]`；
2. `AgentLoop` 每轮把这份定义作为 `options.tools` 传给 `provider.chat()`（`agent-loop.ts:570`）；
3. provider 把它转成对应厂商的 `tools` 参数（OpenAI 格式见 `openai-compatible-provider.ts:331` `toOpenAITools`，Anthropic 格式见 `anthropic-provider.ts:87`）；
4. 模型据此决定是否调用、生成 `tool_calls`；
5. `agent-loop.ts:700` 用 `JSON.parse(tc.function.arguments)` 还原参数，回到 §3 的执行链。

`definition.description` 的质量直接决定 LLM「会不会用对工具」——所以每个工具的描述都写得很细（例：`read_file` 强调「支持分段读取大文件」，`edit_file` 强调「必须与文件内容完全一致」）。

> 💡 类比：你给新员工一本「操作手册」（definitions），他照着决定调哪个工具；手册写不清，他就调错或乱调。

---

## 6. 扩展：加一个新工具

照 `agent-development.md` §6 的步骤：

1. 在 `packages/core/src/tools/` 下新建 `my-tool.ts`，导出 `createMyTool()` 返回 `Tool`；
2. 在 `core/src/index.ts` 的 export 列表加一行；
3. 在 `agent-loop.ts` 的 `ensureInitialized()` 里 `this.toolRegistry.register(createMyTool(...))`（或并入某个 `create*()` 工厂）；
4. LLM 下一轮自动通过 function calling 发现它——**无需改 Agent 主循环**。

注意风险标注：纯只读标 `safe`，有副作用但可控标 `moderate`（会被归一为 risky），不可逆/高危标 `dangerous` 并设 `requiresApproval: true`。

---

## 7. 关键源码地图

- `packages/core/src/types/tool.ts` —— `Tool` / `ToolDefinition` / `ToolContext` / `ToolResult` / `RiskLevel` 类型
- `packages/core/src/tools/tool-registry.ts` —— 注册、按名查找、`execute()`、暴露 definitions
- `packages/core/src/agent/agent-loop.ts` —— `:705-731` 风险归一 + `gateToolExecution()`（HITL 工具门）、`:976` `executeWithTimeout`、`ensureInitialized()` 动态注册 RAG/MCP
- `packages/core/src/tools/file-tools.ts` —— 文件工具 + `resolveSafePath` 路径防护
- `packages/core/src/tools/bash-tool.ts` —— `bashTool`（命令黑名单/白名单 + cwd 限制）
- `packages/core/src/tools/search-tools.ts` / `git-tools.ts` / `git-extended-tools.ts` / `web-tools.ts` / `project-tools.ts` / `task-tools.ts` / `code-gen-tools.ts` / `browser-tools.ts` / `image-tools.ts` / `rag-tool.ts` —— 各类工具实现
- `packages/core/src/index.ts` —— `createFileTools` / `bashTool` / `createSearchTools` / `createGitTools` / `createWebTools` / `createProcessTools` / `createProjectTools` / `createGitExtendedTools` / `createTaskTools` / `createCodeGenTools` / `createBrowserTools` / `createImageTools` / `createRagTool` 等导出

> 对照 Java 实现在 `ai-coding-tool-java/`，结构与 TS 一一对应（双栈策略：TS 先跑通验证架构，Java 同步实现）。
