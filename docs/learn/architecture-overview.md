# 架构总览：ai-coding-tool 是怎么搭起来的

> 本文是学习文档的**总入口**：用一张全局图帮你建立"项目由哪些零件组成、一次消息从输入到显示经过了什么"的直觉。
> 读完再看各专题文档，就不会迷路。
>
> 前置阅读：[从零讲一遍 Agent 核心架构](/learn/agent-architecture-101)（先看个大概） · [学习指南](/learn/learning-guide)

---

## 1. 这个项目是什么

`ai-coding-tool` 是一个**类 Claude Code 的本地 AI 编程助手**：你用自然语言下指令，它自己读代码、改文件、跑命令，把活干完。
它**不是聊天机器人**，而是能读写文件 / 跑命令 / 搜代码的 Agent。

设计上的三个硬约束（来自产品定位）：

- **本地优先、隐私优先**：数据全放用户本地，云端模型可换本地模型（Ollama）。
- **双栈策略**：先用 **TypeScript** 把架构跑通（相当于参考答案），再用 **Java** 同步实现一份——两边概念一一对应，用来验证「Java 也能写 Agent」。
- **最终目标**：打包成 **Windows 桌面安装包（.exe）**，Web 版只是中间形态。

---

## 2. 仓库结构（pnpm monorepo）

```
ai-coding-tool-ts/
  packages/
    core/        共享内核：Agent 运行时 + 工具 + RAG + LLM + 会话 + 安全
    web/         完整 Web 版（Vue 前端 + Express/WebSocket 后端）
    cli/         命令行版
    desktop/     桌面版（打包目标，Tauri）
    server/      轻量版（桌面审批桥接，是 web/server 的精简镜像）
  docs/          文档（即你正在看的 VitePress 站，在父目录）
```

> 本学习文档主要基于 `core/`（TS 参考实现）。Java 端结构同构，可对照阅读。

`core` 内部按职责分包：

| 包 | 职责 | 代表文件 |
|---|---|---|
| `agent/` | Agent 运行时（ReAct 循环、HITL、中断） | `agent-loop.ts` `main-agent.ts` `agent-registry.ts` |
| `tools/` | 内置工具（文件/命令/搜索/Git/...） | `tool-registry.ts` `bash-tool.ts` |
| `rag/` | 检索增强（切块/向量/embedding） | `rag-service.ts` `chunker.ts` |
| `llm/` | 模型适配层 | `providers.ts` `openai-compatible-provider.ts` |
| `context/` | 会话记忆与上下文组装（#29） | `context-composer.ts` `memory-retriever.ts` |
| `planning/` | 意图分析 / 任务规划 / 评估 | `task-planner.ts` `intent-analyzer.ts` |
| `session/` | 会话/任务持久化（SQLite） | `session-manager.ts` |
| `mcp/` `plugin/` | 外部工具接入 | `mcp-manager.ts` `plugin-manager.ts` |
| `security/` | 安全红线 | `security-manager.ts` |
| `config/` | 配置读写与 apiKey 加解密 | `config-persistence.ts` |

---

## 3. 一次消息的旅程（端到端数据流）

这是理解整个项目最关键的一张图：用户发一条消息，到聊天框看到结果，中间发生了什么。

```
浏览器(Vue)
  │  useAgent.ts 输入消息
  ▼
WebSocket ─────────────────────────────────────────────────────────────┐
  │                                                                      │
  ▼                                                                      │
后端 agent-service.ts (guardedRun)                                       │
  │  ① 解析 workspacePath 优先级：workspaceDir > projectPath > config      │
  │  ② 按 projectPath 经 AgentRegistry 取/建 AgentLoop（core 缓存复用）   │
  │  ③ 注入 ToolRegistry / RagService / ContextComposer / PostProcessor    │
  ▼                                                                      │
AgentLoop.run() / executePlan()  ── ReAct 循环                            │
  ├─ LLMProvider.chat()            对接模型（流式）                       │
  ├─ ToolRegistry.execute()        调工具（文件/命令/搜索/...）            │
  ├─ RagService.search*()          检索代码/会话/画像/任务记忆             │
  ├─ MainAgent                     沉淀用户画像                           │
  └─ supervision / HITL            危险动作弹确认（interrupt）            │
  │                                                                      │
  │  产出 AgentEvent 流（AsyncGenerator<AgentEvent>）                     │
  ▼                                                                      │
processAgentEvent() ── AgentEvent → WSMessage                            │
  ├─ 实时推给前端（渲染聊天/工具/任务卡/中断卡/Diff）                      │
  └─ 持久化 SessionManager（SQLite：messages / task_* / agent_events）    │
  │                                                                      │
  ▼                                                                      │
WebSocket ─────────────────────────────────────────────────────────────┘
  │
  ▼
浏览器(Vue) 渲染
```

> 一句话：**core 是大脑（产出事件流），web/server 是神经（把事件翻译成 WS 消息并落库），前端是脸（把消息渲染成 UI）**。

---

## 4. 关键概念地图（去哪读）

| 概念 | 一句话 | 深入文档 |
|---|---|---|
| ReAct 循环 | Agent 的心脏：`想→做→看→再想` | [Agent 开发实战](/learn/agent-development) |
| AgentEvent | core 与前端之间的「电报协议」 | [Agent 开发实战 §2](/learn/agent-development) |
| HITL 中断-恢复 | 危险动作必须真人点确认 | [Agent 开发实战 §4](/learn/agent-development) · [安全红线](/learn/security) |
| Tool Registry | 管理所有可被 LLM 调用的工具 | [工具系统](/learn/tools-system) |
| LLM Provider | 统一对接不同模型（含本地 Ollama） | [LLM Provider](/learn/llm-provider) |
| RAG | 检索增强：让 Agent 有长期记忆 | [RAG](/learn/rag) |
| 会话记忆 | 话题线程 + 历史向量召回 | [会话记忆](/learn/session-memory) |
| 任务规划 | 把大目标拆成小步 + 步骤确认 | [任务规划](/learn/task-planning) |
| MCP / 插件 | 运行时接入外部工具 | [MCP 与插件](/learn/mcp-plugins) |
| 持久化 | SQLite 存会话/任务/事件 | [SQLite 会话持久化](/learn/sqlite-session-persistence) |
| 安全红线 | 凭据过滤 / 命令路径防护 / 信任渐进 | [安全红线](/learn/security) |
| 目录级 Agent | 一个目录 = 一个常驻 agent（v2.1） | [会话工作目录与 Agent 架构](/learn/workspace-agent) |

---

## 5. 推荐学习路线

1. **建立直觉**：[从零讲一遍 Agent 核心架构](/learn/agent-architecture-101) → [学习指南](/learn/learning-guide)
2. **看懂 Agent 怎么写**：[Agent 开发实战](/learn/agent-development)（重点：双路径、事件流、HITL）
3. **逐个攻破子系统**：按上表挑你关心的专题
4. **本地跑起来**：[快速上手](/learn/quick-start)，边读边改
5. **对照 Java 端**：验证「同一套架构，两种语言都能写」

> 💡 初学者最容易卡的点是「事件流」：core 不是算完一次性返回，而是 `async function*` 一边跑一边 `yield` 事件。
> 理解了 `AgentEvent`，整条链路就通了。
