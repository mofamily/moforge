# Spring AI 技术栈调研

> 调研时间：2026-09-09（草稿）/ 2026-09-10（定稿）
> 调研目的：本项目（`ai-coding-tool`）从启动到现在已历时较久，期间 Spring 生态的 AI 能力发生了跨越式演进。本文梳理当前（截至 2026 年中）Spring AI 及其衍生生态的最新状态，并对标本项目 `ai-coding-tool-deepagent`（Python 后端，以 `deepagents` 引擎驱动零改动的现有 Vue 前端），给出「能借鉴什么、下一步往哪走」的结论。
> 阅读配套：[Python 后端文档](/python/) / [学习文档 · 任务规划](/learn/task-planning)

---

## 1. 结论先行（TL;DR）

- **Spring AI 已从「能调模型」进化为「企业级 Agent 编排底座」**：1.0 GA（2025-05-20）锁定稳定 API，1.1 GA（2025-11）把 **MCP 原生支持**作为重磅特性，截至 2026-06 已迭代到 **1.0.9 / 1.1.8**，2.0.0 进入 M4（面向 Spring Framework 7 / Java 21+）。
- **Spring AI Alibaba 是「Java 版 LangGraph」**：在 Spring AI 之上提供 `Graph Core`（StateGraph/Node/Edge/OverAllState）+ `Agent Framework`（ReactAgent + 四大 Multi-Agent 模式），内置 Context Engineering 与 Human-in-the-Loop。
- **JManus / Lynxe 是 Spring AI Alibaba 上的「纯 Java Manus」参考实现**（PLAN-ACT 模式），证明这套栈能做出生产级通用 Agent。
- **对本项目的启示**：我们 Python 后端的 `ReAct 子循环 + 任务规划（Orchestrator-Workers）+ 嵌套步骤 + HITL 授权门`，与 Spring AI Alibaba 的 `ReactAgent / Graph 嵌套子图 / HumanFeedbackNode` 几乎一一对应。**最大差距在 MCP 原生支持**——Spring AI 1.1 已把 MCP 作为一等公民，而我们的前端协议尚未纳入 MCP 工具通道，这是值得跟进的方向。
- **选型建议**：若未来要做 Java 版后端（项目本就是 TS / Java 双栈策略），直接用 **Spring AI Alibaba Agent Framework + Graph** 比自己造轮子更稳；它等价于我们现在在 Python 里手写的那套编排语义。

---

## 2. Spring AI 1.x（官方框架）核心能力

### 2.1 版本演进时间线

| 版本 | 时间 | 里程碑意义 |
|---|---|---|
| 1.0 GA | 2025-05-20 | 首个正式版，API 稳定，标志 Spring 生态全面拥抱 AI |
| 1.1 GA | 2025-11 | 整合 **MCP**；850+ 项改进、354 项新特性、241 个 bug 修复 |
| 1.1.3 | 2026-03 | 19 个新特性，升级至 Spring Boot 3.5.11 |
| 1.1.4 | 2026-05 | 运行时动态禁用结构化输出，稳定性优化 |
| 1.0.9 / 1.1.8 | 2026-06-12 | 依赖升级（Spring Boot 3.5.15、MCP SDK 0.18.3），含 CVE-2026-47835 安全修复 |
| 2.0.0-M4 | 2026 | 下一代版本开发中，兼容 Spring Framework 7.x / **Java 21+** |

> 来源：`spring.io/blog/2026/06/12/spring-ai-1-1-8-1-0-9-avaialble-now`；CSDN《Spring AI:Java 生态的生成式 AI 应用框架(2026 最新版)》。

### 2.2 ChatClient —— 核心入口（Builder 风格）

取代早期 `AiClient`。流式 DSL，支持同步/流式调用、Advisor 拦截、自动会话记忆。官方推荐首选交互方式。

```java
ChatClient chatClient = ChatClient.builder(chatModel)
    .defaultSystem("你是一个贴心助手")
    .build();

String answer = chatClient.prompt()
    .user("北京今天啥天气?")
    .call()
    .content();
```

> 设计哲学：ChatClient 复用 WebClient 的 fluent builder 风格，与 Spring 生态 cohesion 强——这是它相对 LangChain 的核心优势。

### 2.3 Advisors API —— 横切关注点的统一拦截层

Advisors 是 Spring AI 的「拦截器链」，不止用于 RAG/记忆，还天然适配 **成本追踪、安全过滤、Prompt 版本管理、审计日志、A/B 测试**。这与 LangChain 的 callback 架构没有干净对应物。

- `QuestionAnswerAdvisor`：开箱即用的 RAG 问答 Advisor。
- `MessageChatMemoryAdvisor`：会话记忆 Advisor。
- `RecursiveAdvisor`（1.1 新增）：「自进化 Agent」——一个 AI 觉得答案不够好，自动喊另一个 AI 优化。

### 2.4 VectorStore / RAG 抽象

统一 `VectorStore` 抽象，覆盖 **PGVector / Milvus / Redis / Chroma** 等 20+ 向量库。配合 `EmbeddingModel`、`QuestionAnswerAdvisor` 即可搭出 RAG 管线。

> 对照：本项目 Python 端 RAG 走 `OpenAICompatibleEmbeddingProvider` + 自研 `VectorStore`，语义等价；差别是 Spring AI 的 VectorStore 是标准化接口，可换库不换代码。

### 2.5 结构化输出 / 多模态 / MCP 原生支持

- **结构化输出**：`BeanOutputConverter` 把 LLM 输出直接绑到 Java Bean（等价于我们 `planning.py` 里用 Pydantic 解析 plan JSON）。
- **多模态**：图像识别、视频理解、音频转录（GPT-4o、Qwen-VL 等）。
- **MCP 原生支持（1.1 起重磅）**：`@McpTool` 注解声明工具，ChatClient 自动发现并调用；MCP SDK 已到 0.18.3（2026-06）。**任何 MCP Server 跨语言可消费**（Java 暴露的工具，Python/TS Agent 也能用）——这是协议最持久的价值。

### 2.6 可观测性 & Prompt 缓存

- **Micrometer 可观测性**：Advisors 与 Micrometer 集成，Token/耗时/调用链可监控。
- **Prompt 缓存降本（1.1）**：Claude/Bedrock 支持 `cacheMode`（`SYSTEM_AND_TOOLS` 约降本 90%）。

### 2.7 Spring AI 2.0 预告

2.0.0 将兼容 Spring Framework 7.x 与 **Java 21+**，预计不久后 GA。生产落地建议先锁 1.1.x GA。

---

## 3. Spring AI Alibaba —— Java 版 LangGraph

> 一句话定位：**如果说 Spring AI 是 Java 领域的 LangChain，那么 Spring AI Alibaba 更像 Java 领域的 LangGraph**。它不是「阿里云套壳」，而是完整的 Agentic AI 编排框架。

2024-09 开源，2025 年完成从「单 Agent 工具调用」到「多智能体并行 + Agent Skills 渐进式披露」的跃迁。

### 3.1 三层架构

```
┌─────────────────────────────────────────────┐
│  Agent Framework 层（开发者入口）              │
│  ReactAgent / Sequential / Parallel /        │
│  Routing / Loop  内置 Context Engineering + HITL│
└─────────────────────────────────────────────┘
                   ↓ 运行在 Graph 之上
┌─────────────────────────────────────────────┐
│  Graph Core 层（运行时基座）                   │
│  StateGraph / Node / Edge / OverAllState      │
│  条件路由 / 嵌套图 / 并行 / 流式 / 中断恢复      │
└─────────────────────────────────────────────┘
                   ↓ 基于
┌─────────────────────────────────────────────┐
│  Augmented LLM 层（Spring AI 基础抽象）         │
│  ChatModel / Message / Tool / MCP / VectorStore│
└─────────────────────────────────────────────┘
```

### 3.2 Graph Core —— 有状态工作流引擎

设计灵感来自 LangGraph，核心是「**构建 → 编译 → 执行**」三阶段：

- `StateGraph`：状态图主类，声明式 `addNode` / `addEdge` / `addConditionalEdges` 定义结构；编译为 `CompiledGraph`。
- `Node`：执行单元（函数式接口 `AsyncNodeAction`），接收 `OverAllState`、返回状态增量 `Map`。
- `Edge`：节点间流转；固定边 + 条件边（`EdgeAction` 返回节点名决定走向）。
- `OverAllState`：全局共享状态容器，键策略 `ReplaceStrategy` / `AppendStrategy` 控制合并方式。
- **能力**：条件路由、嵌套子图、并行分支、原生 Streaming、**Human-in-the-Loop（HumanFeedbackNode + checkpoint 中断恢复）**、PlantUML/Mermaid 可视化导出。
- **15+ 预定义节点**：`QuestionClassifierNode`、`LlmNode`、`KnowledgeRetrievalNode`、`ToolNode`、`HumanFeedbackNode`、`ExpanderNode`、`TranslatorNode`、`HttpNode` 等（对齐低代码平台）。

```java
StateGraph graph = new StateGraph("deep research", keyStrategyFactory, serializer)
    .addNode("coordinator", node_async(new CoordinatorNode(chatClientBuilder)))
    .addNode("planner", node_async(new PlannerNode(chatClientBuilder)))
    .addNode("human_feedback", node_async(new HumanFeedbackNode()))
    .addEdge(START, "coordinator")
    .addConditionalEdges("coordinator", edge_async(new CoordinatorDispatcher()),
        Map.of("planner", "planner", END, END))
    .addEdge("planner", "human_feedback");
// ... 编译后 invoke / stream
```

### 3.3 Agent Framework —— 四种 Multi-Agent 模式

| 模式 | 语义 | 典型场景 | 对标本项目 |
|---|---|---|---|
| `ReactAgent` | ReAct（Reason→Act→Observe 循环） | 通用单 Agent | 我们 `runner.py` 的 `.stream()` ReAct 子循环 |
| `SequentialAgent` | 顺序执行，上一步输出喂下一步 | 意图→规划→执行→汇总 | 我们的逐步执行（`_run_plan_steps`） |
| `ParallelAgent` | 并行执行后合并 | 多角度研究 | 暂未启用 |
| `RoutingAgent`(LlmRoutingAgent) | LLM 决策动态路由 | 客服分流 | 我们的 IntentAnalyzer 意图分类 |
| `LoopAgent` | 循环直到终止条件 | 多轮迭代优化 | 我们的 `max_turns` 上限保护 |

### 3.4 Context Engineering + HITL 内置

Agent Framework 内置最佳实践策略：**Human-in-the-Loop、上下文压缩、上下文编辑、模型/工具调用限制、工具重试、规划、动态工具选择**。`HumanFeedbackNode` 等待人类确认、可修改状态并恢复执行——这正是我们在前端用 WS 授权门实现的能力。

### 3.5 Agent Skills（渐进式披露）

1.1.2.0 为 ReactAgent 集成 Agent Skills：以「技能」为单位做可复用指令/上下文的**渐进式披露**，Agent 按意图按需加载，降低 Token 消耗。等价于「需要什么工具再去拿」。

### 3.6 A2A + Nacos 分布式协作

提供 Agent-to-Agent 通信，集成 Nacos 实现分布式 Agent 协调（多实例协作）。

### 3.7 版本与依赖映射

| Spring AI Alibaba | 对应 Spring AI | 对应 Spring Boot | JDK |
|---|---|---|---|
| 1.0.0.2 GA | 1.0.x | 3.2.x | 17+ |
| 1.1.0.0-M5 | 1.1.0-M4+ | 3.4.8+ | 17+ |
| 1.1.2.0 | 1.1.2 | 3.2.5 | 17+ |

> 四位版本号：`1.1.2.0` 末位 0 是 Alibaba 内部修订位。模块：`-bom` / `-graph-core` / `-agent-framework` / `-studio`（可视化）/ `spring-boot-starters`（a2a-nacos、config-nacos、graph-observation）。

---

## 4. JManus / Lynxe / DeepResearch / DataAgent 生态

- **JManus**：纯 Java 实现的 Manus（通用 Agent），**PLAN-ACT 模式**，阿里内部使用，基于 Spring AI Alibaba。
- **Lynxe**：JManus 更名后的对外版本。Docker 镜像 `ghcr.io/spring-ai-alibaba/lynxe:v4.7.0`，端口 **18080**。
- **DeepResearch / DataAgent**：Spring AI Alibaba 生态的参考智能体（DeepResearch 内部即用 `StateGraph` 编排 coordinator/planner/researcher/coder/reporter + HumanFeedbackNode）。

> 结论：这套栈已被验证能跑出生产级通用 Agent，不是 PPT 框架。若做 Java 后端，可直接复用其 Graph 编排范式。

---

## 5. 五种 Agent Workflow Patterns（Anthropic 思路）

无论用哪套栈，Agent 工作流的本质是这五种模式的组合（Anthropic《Building Effective Agents》）：

| 模式 | 核心思想 | 何时用 | 本项目对应 |
|---|---|---|---|
| **Chain / Prompt Chaining** | 固定顺序，上一步输出喂下一步 | 步骤可预期、可拆解 | 逐步执行（step 链） |
| **Parallelization** | 同任务并行多次 / 多视角，投票或汇总 | 需多样性或一致性校验 | — |
| **Routing** | 分类后路由到专用子任务 | 不同输入类型走不同处理 | IntentAnalyzer 意图分流 |
| **Orchestrator-Workers** | 中央 LLM 动态拆解任务，派发 worker，汇总结果 | 无法预判子任务、需灵活 | **任务规划（TaskPlanner + 逐步执行）** |
| **Evaluator-Optimizer** | 一个生成、一个评估，迭代优化 | 有清晰评判标准、需打磨 | 评估/自动确认门（近似） |

> 我们项目最贴近 **Orchestrator-Workers**：`IntentAnalyzer` 判复杂度 → `TaskPlanner` 生成步骤 → `_run_plan_steps` 逐步执行 → 评估后决定继续/收尾。这正是 Anthropic 推荐的「复杂任务首选模式」。

---

## 6. 与本项目（deepagent 后端）的对照启示

### 6.1 能力对照表

| 能力 | 本项目（Python deepagents） | Spring AI / Spring AI Alibaba | 差距 |
|---|---|---|---|
| ReAct 循环 | `create_deep_agent` + `.stream(stream_mode=...)` 子循环 | `ReactAgent` | 语义等价；对方是标准化封装 |
| 任务规划 | `IntentAnalyzer` + `TaskPlanner` + 逐步执行 | `Orchestrator-Workers` / `PlannerNode` | 等价 |
| 嵌套步骤 | `depth`/`path`/`parentStepId` 递归渲染 | `StateGraph` 嵌套子图 | 等价 |
| HITL 授权门 | 前端 WS `task_plan` 等待用户确认 | `HumanFeedbackNode` + checkpoint | 等价；对方有状态持久化 |
| 上下文/记忆 | window + RAG + 会话记忆三件套 | `MessageChatMemoryAdvisor` + Context Engineering（压缩/编辑） | 对方更成体系 |
| 工具系统 | 自研 `tools.py` | `@McpTool` / `ToolNode` | 我们有但**非 MCP** |
| **MCP 工具通道** | **未接入** | **1.1 原生支持，一等公民** | **主要差距** |
| 可观测性 | 自研日志 | Micrometer 原生集成 | 对方开箱即用 |
| 多 Agent 协作 | 单 Agent | Sequential/Parallel/Routing/Loop + A2A/Nacos | 对方完备 |
| 分布式/持久化 | SQLite 会话持久化 | Checkpoint 图快照 | 对方图级持久化更强 |

### 6.2 可借鉴点 / 下一步建议

1. **把 MCP 纳入前端协议（最高优先级）**：Spring AI 1.1 已证明 MCP 是跨语言工具通道。建议在 `ws.ts`/`task.ts` 增加 MCP 工具发现/调用事件，让后端（无论 Python/Java）通过 MCP 暴露工具，与前端的工具门统一。
2. **规划态持久化（checkpoint）**：当前 `runner.py` 用「自包含 prompt 携带上下文」模拟跨 `.stream()` 续上下文（因 `deepagents` 默认无 checkpointer）。若迁到 Spring AI Alibaba Graph，可天然获得 checkpoint 中断恢复——与前端 HITL 门更贴合。
3. **Context Engineering 标准化**：借鉴对方的上下文压缩/编辑/动态工具选择，把 `context.py` 的 window 策略升级为可配置策略组。
4. **Java 后端若启动，直接用 Spring AI Alibaba**：不必重复造 Graph/ReactAgent/HITL，复用其 `Agent Framework + Graph`，仅替换模型层（通义/DeepSeek/Ollama）与前端契约映射。

---

## 7. 参考来源

- Spring AI 1.0.9 / 1.1.8 发布说明：`https://spring.io/blog/2026/06/12/spring-ai-1-1-8-1-0-9-avaialble-now`
- Spring AI 2026 最新版综述（CSDN）：`https://blog.csdn.net/2604_96086107/article/details/162412356`
- Spring AI 1.1 MCP / Advisors 实战（阿里云开发者）：`https://developer.aliyun.com/article/1712635`
- Spring AI Alibaba Graph 核心概念（CSDN）：`https://blog.csdn.net/qq_43437874/article/details/160326075`
- Spring AI Alibaba 三层架构与 Agent Framework 剖析：`https://blog.csdn.net/qq_43437874/article/details/160326075` 衍生文（社区）
- Spring AI Alibaba 智能 Agent 开发实战指南（CSDN）：`https://blog.csdn.net/TraitsW/article/details/155613644`
- What is Spring AI Alibaba Graph（官方英文文档）：`https://java2ai.com/en/docs/1.0.0.2/tutorials/graph/whats-spring-ai-alibaba-graph`
- MCP Java SDK 与 Spring AI 集成（CSDN）：`https://blog.csdn.net/qq_43437874/article/details/161749612`
- Anthropic《Building Effective Agents》（五种 Workflow Patterns 原始出处）
