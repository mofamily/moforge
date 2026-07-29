# 会话工作目录与目录级 Agent 架构（v2.1 白话版）

> 本文把一份「需求梳理（v2.1 冻结版）」翻译成**人话**，帮你理解：为什么 Agent 要按「目录」来组织，而不是按「每次聊天」来组织。
> 这是项目下一步的架构升级方向，理解它你就懂了"这个项目想长成什么样"。
>
> 前置阅读：[架构总览](/learn/architecture-overview) · [Agent 开发实战](/learn/agent-development)
> 原始需求（严谨版）：`docs/design/v2.1-会话工作目录与Agent架构/会话工作目录与Agent架构目标需求梳理 2026-07-27 13-48-09.md`

---

## 1. 先说人话：用户想要什么

用户的直觉很朴素，三句话：

1. **默认空间应该是 Agent 安装目录下的 `workspace/`**，而且**每次创建任务按时间建一个子目录**（一个任务一个文件夹，互不污染）。
2. **一个会话应该绑定一个目录 + 一个常驻 Agent**（不是聊一句就扔、下次重来）。
3. 应该有一个**总 Agent** 统筹所有会话，把各目录学到的用户偏好汇总起来。

翻译成架构语言，就是下面两件事：

- **A（必做）**：每个**项目目录**绑定一个 agent（持续学习用户）；其下每次任务建时间子目录，做文件隔离。
- **B（预留）**：总 agent = 跨目录的**用户画像聚合器**；目录 agent 的画像增量同步给总 agent。

---

## 2. 两层目录模型（核心）

```
WORKSPACE_ROOT/                          ← 所有项目的父（项目相关，可配置）
  <project-a>/                           ← 层1：项目工作根【agent 绑定层】= 现有 projectPath
    .agent/profile.json                  ← 目录级用户画像（B：目录 agent 维护）
    <task-20260727-143015-slugA>/        ← 层2：任务隔离子目录【会话层】= 新增 workspaceDir
    <task-20260727-150022-slugB>/        ← 每次新任务一个，文件隔离
  <project-b>/
    ...
```

- **层1 · 项目工作根（agent 绑定层）**：用户选定的项目目录 = agent 的"主目录"。**一个目录 = 一个 agent**，跨该目录下所有任务持续学习用户偏好。
  - 这其实就是现有的 `projectPath` 字段。
  - **用户指定一个新项目目录（层1）→ 新建/绑定一个目录 agent**（按 `projectPath` 索引缓存）。
  - **同目录的新任务复用同一个 agent**；仅当该目录 agent 丢失（如任务被删、找不到对应 agent）才新建。
- **层2 · 任务隔离子目录（会话层）**：在"项目工作根"下，每次新建任务/会话时建 `YYYYMMDD-HHMMSS-<slug>/`。`AgentLoop` 的 `workspacePath` 指向它 → 本次任务的文件读写 / 命令 cwd 全部落在此目录，任务间互不污染。

> ⚠️ **最容易混淆的一点**：建任务子目录（层2）**不等于**建 agent。
> 只有**用户指定新项目目录（层1）才会新建/绑定目录 agent**。agent 在层1常驻、跨任务学习；
> 任务子目录只在运行时切换 `workspacePath` 做隔离。**不会"用户问一个问题就创建一个 agent"。**

---

## 3. 数据模型

| 层 | 字段 | 说明 |
|---|---|---|
| 目录层（agent 绑定） | `projectPath`（现有） | 项目工作根，agent 身份锚点 |
| 任务层（隔离） | 新增 `workspaceDir: string` | 任务子目录绝对路径；空串=兼容旧会话 |
| 预留（B 共用） | 新增 `agentId?: string` | 该目录 agent 实例 id（当前按 `projectPath` 推导） |
| 预留（B 共用） | 新增 `agentType?: 'default' \| 'worker' \| 'planner'` | 默认 `'default'` |

兼容：旧会话（无 `workspace_dir`）沿用 `projectPath` 作工作根，行为完全不变（其任务不隔离，但现有行为不变）。

---

## 4. AgentRegistry：所有 `new AgentLoop` 的收口

现在 `AgentLoop` 是按 `sessionId` 缓存复用（`sessionAgents: Map<sessionId, AgentLoop>`）。
v2.1 把它重构为**按 `projectPath` 索引**的注册表，语义才正确——一个目录一个 agent。

```ts
interface AgentRegistry {
  acquire(projectPath: string, spec: AgentSpec): AgentLoop;  // 按目录获取/创建 agent（跨任务缓存、持续学习）
  get(projectPath: string): AgentLoop | undefined;
  release(projectPath: string): void;
  list(): AgentLoop[];
}
```

> **硬性约束**：所有 `new AgentLoop(...)` 改经 `AgentRegistry.acquire(projectPath, ...)`，**禁止业务代码散落 `new AgentLoop`**。
> 这样目录级 agent 的缓存、复用、持续学习才有唯一的真相来源。

---

## 5. 目录画像 + 总 agent（B 预留）

- **目录级用户画像**：每个目录 agent 维护"该目录下的用户偏好、习惯、常用技术栈"。
  存储约定：`<projectPath>/.agent/profile.json`（区别于现有 `MainAgent` 用户级单例，演进为**目录级**）。
- **总 agent = 用户画像聚合器（不是任务调度器）**：

```
任务执行 → 目录 agent 学习 → 更新目录画像(.agent/profile.json)
         → 同步增量给总 agent → 总 agent 合并 → 全局用户理解越来越清晰
```

- **总 agent 不调度任务执行**，它是画像聚合/同步中心。
- **同步时机**：每次任务结束触发增量同步（后续可扩展为实时）。
- **`MainAgent` 处理**：复用为总 agent 聚合器，避免重复概念。

> 这部分（B）是**预留架构**：现在不写完整同步，但让架构不锁死单 agent，并锁定"目录增量 → 总 agent"的契约，未来接入不用推倒重来。

---

## 6. 与现状的对比

| | 现状 | v2.1 目标 |
|---|---|---|
| agent 粒度 | 按 `sessionId` 缓存复用单实例 | 按 `projectPath`（目录级），跨任务学习 |
| 工作目录 | 扁平 `projectPath` 单字段，无任务子目录 | 两层：项目工作根 + 任务隔离子目录 |
| 总 agent | `MainAgent` 仅用户级画像 | `MainAgent` 演进为跨目录画像聚合器 |
| 新建 agent 时机 | 每个 session 一个 | 仅用户指定新项目目录时 |

---

## 7. 验收标准（A 功能，节选）

- [ ] 每个项目工作根下，新建任务自动建 `YYYYMMDD-HHMMSS-<slug>/` 子目录
- [ ] 该任务所有文件操作 / bash cwd 落在此子目录，多任务间互不污染
- [ ] `SessionMeta` / DB / 前端均正确记录并展示 `workspaceDir`（任务层）+ `projectPath`（目录层）
- [ ] 旧会话（无 `workspaceDir`）回退 `projectPath`，行为不变
- [ ] 用户指定新项目目录 → 新建/绑定目录 agent（按 `projectPath` 索引）；同目录复用
- [ ] 所有 `new AgentLoop` 经 `AgentRegistry.acquire(projectPath)`，无散落直接 new

---

## 8. 源码指引（现状基线）

- `packages/core/src/agent/agent-loop.ts` —— `run()` / `executePlan()` / `gateToolExecution()` / `ensureInitialized()`
- `packages/core/src/agent/agent-registry.ts` —— 目录级 agent 注册表（v2.1 新增）
- `packages/core/src/agent/directory-profile.ts` —— 目录画像读写（v2.1 新增）
- `packages/core/src/agent/main-agent.ts` —— 用户画像单例（将演进为总 agent 聚合器）
- `packages/web/server/src/services/agent-service.ts` —— `guardedRun` 解析 `workspacePath` 优先级、缓存复用
- `packages/core/src/session/session-manager.ts` —— `conversations` 表（将加 `workspace_dir` 列）

> 注：本文描述的是**需求/设计基线**。落到代码时以实际实现为准，可对照 `docs/design/v2.1-会话工作目录与Agent架构/` 下的两份原始文档。
