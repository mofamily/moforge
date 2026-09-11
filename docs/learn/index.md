# 学习文档

共享学习资料（语言无关），以本项目 `ai-coding-tool`（类 Claude Code 的本地 AI 编程助手）为教材，讲清 Agent 是怎么设计、怎么写出来的。
文档已归集进 VitePress，统一在左侧「学习文档」导航下阅读。

---

## 推荐阅读顺序

### 第 1 步：建立直觉（先看这些）

| 文档 | 讲什么 |
|---|---|
| [从零讲一遍 Agent 核心架构](/learn/agent-architecture-101) | 零基础入门：用本项目代码串起 ReAct / 工具 / RAG / 规划 / 安全 / 双栈 |
| [学习指南](/learn/learning-guide) | 技术科普：ReAct、Function Calling、Token、流式响应，以及和你已有 Java/Web 知识的映射 |
| [架构总览](/learn/architecture-overview) | 全局图：monorepo 结构、一次消息的端到端数据流、关键概念地图 |

> 🐍 另有一份 **Python 后端（deepagent）** 用 `deepagents` 引擎驱动同一套前端：见左侧「Python 后端」导航（[总览](/python/) / [架构与前端契约](/python/架构与前端契约) / [任务规划实现](/python/任务规划实现) / [运行与部署](/python/运行与部署)）。其任务规划语义与本页 [任务规划](/learn/task-planning) 一一对应，仅引擎不同。
>
> 🌱 想看外部技术栈怎么演进、与本项目有何对照，见左侧「Spring AI 调研」导航（[调研总览](/spring-ai/) / [Java Spring AI Alibaba 后端](/spring-ai/java-backend)）——梳理了 Spring AI 1.x GA、Spring AI Alibaba（Java 版 LangGraph）、JManus/Lynxe 生态，以及五种 Agent Workflow Patterns 与本项目的对照启示；并用 Spring AI Alibaba 实际落地了一份零改动驱动前端的 Java 后端（含 Skills 子系统与 MCP 客户端）。

### 第 2 步：看懂 Agent 怎么写

| 文档 | 讲什么 |
|---|---|
| [Agent 开发实战](/learn/agent-development) | 重点推荐：run/executePlan 双路径、AgentEvent 事件流、HITL 中断-恢复、工具门、信任渐进 |
| [会话工作目录与 Agent 架构](/learn/workspace-agent) | v2.1 白话版：两层目录模型、目录级 agent、总 agent 画像聚合（下一步架构方向） |

### 第 3 步：逐个攻破子系统

| 文档 | 讲什么 |
|---|---|
| [LLM Provider](/learn/llm-provider) | 模型适配层：统一接口、流式、Function Calling、Ollama 本地模型 |
| [工具系统](/learn/tools-system) | Tool 接口、内置工具清单、风险三档、工具如何被 LLM 发现 |
| [RAG 检索增强](/learn/rag) | 切块 / Embedding / 向量集合 / 分面检索 / 增量索引 |
| [会话记忆](/learn/session-memory) | 记忆三件套（Topic/Thread/Memory）+ 上下文组装 |
| [任务规划](/learn/task-planning) | 意图分析 / 任务规划 / 评估 / 自动确认门 / 三路分流 |
| [MCP 与插件](/learn/mcp-plugins) | 运行时接入外部工具：MCP 客户端/传输/管理器、插件机制 |

### 第 4 步：数据与底线

| 文档 | 讲什么 |
|---|---|
| [SQLite 会话持久化](/learn/sqlite-session-persistence) | 为什么从 JSON 迁到 SQLite、表设计、WAL、事务 |
| [安全红线](/learn/security) | 凭据过滤 / 命令路径防护 / HITL 工具门 / 信任渐进 |

### 第 5 步：动手

| 文档 | 讲什么 |
|---|---|
| [快速上手](/learn/quick-start) | 本地把项目跑起来：装依赖、配模型、启动 Web/CLI、常见坑 |

---

> 阅读建议：先建立直觉（第 1 步），再深入 Agent 实现（第 2 步），然后按需查子系统专题。所有文档均基于 `packages/core/src` 真实代码，关键结论附 `文件:行号`。
