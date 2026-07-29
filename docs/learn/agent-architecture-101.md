# 从零讲一遍 Agent 核心架构（以本项目为教材）

> 这是一份**零基础入门**讲解：用你自己的项目代码当教材，串起 ReAct 循环 / 工具系统 / 记忆 RAG / 任务规划 / 安全红线 / 双栈对照。
> 读完这一篇，你会对"Agent 到底是怎么写出来的"有整体直觉；想深入某一块，再去读对应的专题文档（见文末「下一步」）。

前置阅读：无。配套深入：[学习指南](/learn/learning-guide) · [Agent 开发实战](/learn/agent-development) · [架构总览](/learn/architecture-overview)

---

## 目录

1. [Agent 到底是什么](#1-agent-到底是什么)
2. [ReAct 循环：Agent 的心脏](#2-react-循环agent-的心脏)
3. [工具系统：Agent 的手和脚](#3-工具系统agent-的手和脚)
4. [记忆与 RAG：Agent 的长期大脑](#4-记忆与-ragagent-的长期大脑)
5. [任务规划：把大目标拆成小步](#5-任务规划把大目标拆成小步)
6. [安全红线：不能碰的底线](#6-安全红线不能碰的底线)
7. [双栈对照：TS vs Java](#7-双栈对照ts-vs-java)
8. [你可以从哪里开始读代码](#8-你可以从哪里开始读代码)

---

## 1. Agent 到底是什么

一句话：**Agent = LLM（大脑）+ 循环（思考）+ 工具（手脚）+ 记忆（经验）**。

普通聊天机器人是「你问我答」——一问一答就结束了。Agent 是「你给目标，它自己想办法一步步干到底」：
它先**想**（LLM 决定下一步做什么），然后**做**（调用工具改文件 / 跑命令 / 搜代码），
看到**结果**后再**想**，如此循环，直到目标完成。

> 🧠 这个「想 → 做 → 看 → 再想」的循环，学术上叫 **ReAct**（*Reasoning + Acting*）。
> 你项目里每一个 agent 入口，本质上都是一个 ReAct 循环。

---

## 2. ReAct 循环：Agent 的心脏

核心代码在 `packages/core/src/agent/agent-loop.ts` 的 `run()`（Java 端对应 `AgentLoopImpl.java` 的 `run()`，结构完全一致）。

```
用户目标 ──▶ ① 想(LLM) ──▶ 有 toolCall? ──是──▶ ② 做(工具) ──▶ ③ 看(结果) ──┐
                  ▲                                                          │
                  │                                                          │
                  └──────────────── 没有 toolCall → 输出最终回复，循环结束 ◀─┘
```

`run()` 的骨架（已简化）：

```ts
async function* run(userMessage: string): AsyncGenerator<AgentEvent> {
  messages.push({ role: 'user', content: userMessage });

  for (let turn = 0; turn < maxTurns; turn++) {        // 循环最多 N 轮
    const chunk = await provider.chat(messages);        // ① 想：把历史发给 LLM
    // LLM 决定要调哪些工具（chunk.toolCalls）

    if (noToolCalls(chunk) && hasText(chunk)) {
      yield { type: 'text', content: chunk.content };    // ② 没有工具调用 = 任务完成
      break;                                             // ← 退出循环
    }
    // ③ 执行每个工具调用，把结果塞回 messages，进入下一轮"想"
    for (const tc of chunk.toolCalls) {
      const result = await toolRegistry.execute(tc);
      messages.push({ role: 'tool', content: result.output });
    }
  }
}
```

> 💡 **关键认知点**
> - 循环是显式的 `for` 循环，不是 LLM 自己递归。上限 `maxTurns`（本项目 30）防止失控。
> - 「想」和「做」的交界，就是 LLM 返回的 `tool_calls` 字段。有 toolCall → 继续循环；没有 → 结束。
> - 上下文就是 `messages` 数组。工具结果以 `role: "tool"` 塞回去，下一轮 LLM 就能「看见」刚才发生了什么。

---

## 3. 工具系统：Agent 的手和脚

工具让 Agent 从「嘴炮」变成「能干活」。本项目工具都在 `packages/core/src/tools/`（TS）与 `ai-tool-core/.../tools/`（Java）：
文件读写、Bash、搜索、Git、Web、项目、任务、工具箱。

一个工具长什么样（概念）：

- `name`：给 LLM 看的名字，如 `read_file`
- `description`：告诉 LLM 这个工具能干嘛（决定它会不会调）
- `parameters`：JSON Schema，约束入参
- `riskLevel`：`safe / risky / dangerous` —— 决定要不要弹确认框
- `handler(params)`：真正干活的代码

> ⚠️ **工具调用不是自动放行**。危险操作（如 Bash 删文件、改受保护文件）会触发确认让用户点，或根据安全规则直接拦截。这部分在 [安全红线](/learn/security) 展开。

---

## 4. 记忆与 RAG：Agent 的长期大脑

LLM 上下文窗口有限，且每次对话「失忆」。RAG（Retrieval-Augmented Generation）让 Agent
**按需检索**历史对话和相关代码，再喂给 LLM。

**数据流**（写入 ↔ 读取）：

```
用户消息
  └─▶ EmbeddingProvider.embed(text)   // 文本 → 向量（真实调用 /embeddings）
  └─▶ 向量库存入向量
  └─▶ 对话中：query 也 embed → 余弦检索最相关片段 → 注入 prompt
```

本项目双端实现对比：

| | TS 端 | Java 端 |
|---|---|---|
| 向量库 | 向量集合（CollectionManager，落 `<workspacePath>/.aitool/rag`） | 自研 `VectorStore`（余弦检索） |
| Embedding | `embedding-provider.ts` | `OpenAICompatibleEmbeddingProvider`（真实调 `/embeddings`，路由 zhipu/qwen/openai/deepseek；Ollama 本地模型可跳过） |
| 服务层 | `rag-service.ts` | `RagService.java` |

> 🔌 **怎么接上的？** 入口处构造 embedder，再 `agentLoop.setRagService(new RagService(embedder))`。
> 深入请看 [RAG 检索增强](/learn/rag) 与 [会话记忆](/learn/session-memory)。

---

## 5. 任务规划：把大目标拆成小步

复杂任务不能一步到位。Agent 先让 LLM 产出一份「执行计划」（多步骤），再逐步执行。

```ts
async function* executePlan(userMessage: string, plan: TaskPlan) {
  for (const step of plan.steps) {
    yield { type: 'task_step', stepId: step.id, status: 'running' };
    yield* runSingleStep(step.goal);   // 逐步执行（内部也是 ReAct）
    yield { type: 'task_step', stepId: step.id, status: 'completed' };
  }
}
```

> 🗄️ **为什么要把计划落库？**
> - 中途崩了能恢复：从 `task_plans / task_steps / task_tool_calls` 表重建进度。
> - 前端任务面板能实时画进度（Web 端右侧 TaskPanel 消费这些事件）。
> - 这就是 `PlanRecorder` 接口的价值 —— 把「记录」和「执行」解耦，`AgentLoop` 不直接依赖 SQLite。
>
> 深入请看 [任务规划](/learn/task-planning)。

---

## 6. 安全红线：不能碰的底线

Agent 能跑命令、改文件，所以安全是第一条红线。本项目三层防护：

| 防护 | 作用 | 代码位置 |
|---|---|---|
| 凭据脱敏 | LLM 输出里的 apiKey / token 被过滤，防止泄露 | `agent-loop.ts` 的 `filterCredentials()` |
| 敏感文件拦截 | `.env / .secret / .ssh / service-account.json` 等禁止读写删 | `file-tools.ts` 的 `PROTECTED_PATTERNS` |
| 危险命令拦截 | `ssh -L/-R/-D` 隧道、`rm -rf` 类被硬拒或弹确认 | `bash-tool.ts` / `security-manager.ts` |

> 🚫 这三层是「安全红线」，**任何重构都不能削弱**。新增工具时务必评估 `riskLevel` 并接入拦截列表。
> 深入请看 [安全红线](/learn/security)。

---

## 7. 双栈对照：TS vs Java

你刻意用两份实现来验证「Java 也能写 Agent」。对照看，架构一一对应：

| 概念 | TS 端 | Java 端 |
|---|---|---|
| ReAct 循环 | `agent-loop.ts` | `AgentLoopImpl.java` |
| 工具注册 | `tool-registry.ts` | `ToolRegistry.java` |
| 向量存储 | 向量集合（CollectionManager） | 自研 `VectorStore` |
| Embedding | `embedding-provider.ts` | `OpenAICompatibleEmbeddingProvider` |
| 持久化 | SQLite（`session-manager.ts`） | SQLite（`SessionManager.java`） |
| 入口 | Web(Express+WS) / CLI | Web / CLI / **Desktop(JavaFX，最终目标)** |

> 💡 学 Agent 的最佳路径：**先读 TS 版**（类型清晰、代码量小、有测试），再对照 Java 版。
> 两边概念完全一致，差异只在语言惯用法（TS 用 async/await，Java 用同步 + HttpClient）。

---

## 8. 你可以从哪里开始读代码

| 想理解 | 先读（TS） | 对照（Java） |
|---|---|---|
| 主循环 | `packages/core/src/agent/agent-loop.ts` | `ai-tool-core/.../agent/AgentLoopImpl.java` |
| 工具怎么写 | `packages/core/src/tools/*.ts` | `ai-tool-core/.../tools/*.java` |
| RAG | `packages/core/src/rag/rag-service.ts` | `ai-tool-core/.../rag/RagService.java` |
| 任务规划 | `packages/core/src/agent/agent-loop.ts` 的 `executePlan` | `AgentLoopImpl.executePlan / runSingleStep` |
| 持久化 | `packages/core/src/session/session-manager.ts` | `ai-tool-core/.../session/SessionManager.java` |

**下一步（按兴趣深入）：**

- 想建立直觉 → [学习指南](/learn/learning-guide)
- 想看懂 Agent 怎么写 → [Agent 开发实战](/learn/agent-development)
- 想看整体架构与模块关系 → [架构总览](/learn/architecture-overview)
- 想了解某个子系统 → [LLM Provider](/learn/llm-provider) · [RAG](/learn/rag) · [工具系统](/learn/tools-system) · [任务规划](/learn/task-planning) · [会话记忆](/learn/session-memory) · [MCP 与插件](/learn/mcp-plugins) · [安全红线](/learn/security)
- 想本地跑起来 → [快速上手](/learn/quick-start)
