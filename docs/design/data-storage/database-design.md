# 数据库设计文档

## 概述

项目使用**双数据库架构**，两种存储各司其职：

| 数据库 | 路径 | 引擎 | 用途 |
|--------|------|------|------|
| SQLite | `~/.ai-coding-tool/sessions.db` | B-tree | 结构化存储：会话元数据、消息文本、任务计划（精确回放） |
| zvec | `{workspace}/.aitool/rag/` | HNSW 向量索引 | 向量存储：代码片段、对话轮次嵌入（语义检索） |

WAL 模式 + 外键约束。

> **⚠️ 双栈实现说明（2026-07-13 补充）**
> - 本文档描述 **TS 端**架构（SQLite + zvec）。**Java 端向量存储未用 zvec**，改用自研 `VectorStore`（内存索引 + 余弦相似度，`ai-tool-core/.../rag/VectorStore.java`）。
> - **`config` 表已补齐**：`SessionManager.initSchema()` 新增 `config(key TEXT PK, value TEXT)` 表，并提供 `saveConfigValue/loadConfigValue`（G7，2026-07-13）。
> - **任务持久化已落地**：`task_plans / task_steps / task_tool_calls` 三张表现已由 `SessionManagerPlanRecorder` 在 `AgentLoopImpl` 执行计划/单步时真实写入（G7），不再是"骨架"。
> - Java 端 `messages.tool_calls` 当前仍未持久化（`SessionManager.saveSession` 暂只存 role/content），属已知取舍，不阻塞 Web 交互。

---

## 一、整体架构

```
┌───────────────────────────────────────────────────────────────┐
│                      一条对话的数据流                           │
├───────────────────────────────────────────────────────────────┤
│                                                               │
│  用户消息                                                      │
│     │                                                         │
│     ├──► SQLite: INSERT user 消息（精确回放用）                  │
│     │                                                         │
│     ├──► zvec: searchConversation()（语义检索历史记忆）           │
│     │         │                                               │
│     │         └──► 结果注入 LLM 上下文                          │
│     │                                                         │
│     ▼                                                         │
│  LLM 生成回复 + 工具执行                                        │
│     │                                                         │
│     ├──► SQLite: UPDATE assistant content/tool_results         │
│     │                                                         │
│     └──► 对话结束：PostProcessor → zvec.indexConversation()      │
│             本轮对话转为向量，供后续语义检索                       │
│                                                               │
└───────────────────────────────────────────────────────────────┘
```

**两种数据库不互相替代：**
- **SQLite**：切换会话时精确还原对话顺序（`ORDER BY created_at ASC`）
- **zvec**：新对话中自动检索相关的历史记忆（余弦相似度语义搜索）

---

## 二、SQLite 表结构

### ER 图

```
conversations (会话)
    │
    │ 1:N
    ▼
messages (消息)
    │
    │ 会话包含多轮对话的消息记录
    │ 每条消息记录了 role、content、
    │ tool_calls、tool_results、created_at
    │
    ▼
task_plans (任务计划)
    │
    │ 1:N
    ▼
task_steps (任务步骤)
    │
    │ 1:N
    ▼
task_tool_calls (工具调用详情)
```

### conversations（会话表）

| 列名 | 类型 | 说明 |
|------|------|------|
| id | TEXT PK | 会话唯一标识，格式 `YYYYMMDD-HHMMSS-随机6位` |
| name | TEXT | 会话名称，首次对话自动提取用户消息前 20 字 |
| project_path | TEXT | 工作空间路径，如 `/workspace` |
| model | TEXT | 使用的模型名称 |
| created_at | TEXT | 创建时间（ISO 8601） |
| updated_at | TEXT | 最后更新时间（ISO 8601） |

### messages（消息表）

| 列名 | 类型 | 说明 |
|------|------|------|
| id | TEXT PK | 消息 UUID |
| conversation_id | TEXT FK | 所属会话，关联 `conversations.id`，级联删除 |
| role | TEXT | `user` / `assistant` / `system` / `tool` |
| content | TEXT | 消息正文 |
| tool_calls | TEXT | JSON，LLM 发起的工具调用列表 |
| tool_results | TEXT | JSON，工具执行结果列表 |
| tokens | INTEGER | 估算的 token 数 |
| created_at | TEXT | 消息创建时间（ISO 8601） |

索引: `idx_messages_conv (conversation_id, created_at)`

**role 说明：**

| role | 内容示例 | 写入方式 |
|------|---------|---------|
| user | "帮我创建一个目录" | `addMessage`（一次性 INSERT） |
| assistant | ""（创建时为空）→ "好的，我来创建..."（流式追加） | `addMessage`（空 content）+ 每次 text 事件 `updateMessage`（UPDATE） |
| tool | "Tool: bash"（工具开始执行的记录） | `addMessage`（一次性 INSERT） |

**关键设计：assistant 消息只有一行**，`content` 和 `tool_results` 通过 SQL `UPDATE` 增量累计，而非重复 INSERT。

### task_plans（任务计划表）

| 列名 | 类型 | 说明 |
|------|------|------|
| id | TEXT PK | 计划 ID |
| session_id | TEXT FK | 关联 `conversations.id`，级联删除 |
| user_message | TEXT | 触发该计划的用户消息 |
| goal | TEXT | 任务目标 |
| scope | TEXT | 范围 |
| constraints_json | TEXT | JSON，约束条件 |
| steps_count | INTEGER | 步骤总数 |
| status | TEXT | `pending` / `running` / `completed` / `failed` / `cancelled` / `paused` |
| current_step_index | INTEGER | 当前执行步骤序号 |
| total_complexity | INTEGER | 总复杂度 |
| estimated_duration | TEXT | 预估耗时 |
| started_at | TEXT | 开始时间 |
| completed_at | TEXT | 完成时间 |
| created_at | TEXT | 创建时间 |

### task_steps（任务步骤表）

| 列名 | 类型 | 说明 |
|------|------|------|
| id | TEXT PK | 步骤 ID |
| plan_id | TEXT FK | 关联 `task_plans.id`，级联删除 |
| step_index | INTEGER | 步骤序号 |
| title | TEXT | 步骤标题 |
| description | TEXT | 步骤描述 |
| status | TEXT | `pending` / `running` / `completed` / `failed` / `skipped` |
| safety | TEXT | `safe` / `risky` / `dangerous` |
| complexity | TEXT | `simple` / `moderate` / `complex` |
| dependencies_json | TEXT | JSON，依赖步骤 ID 列表 |
| tool_calls_json | TEXT | JSON，工具调用列表 |
| result_summary | TEXT | 结果摘要 |
| error_message | TEXT | 错误信息 |
| started_at | TEXT | 开始时间 |
| completed_at | TEXT | 完成时间 |
| created_at | TEXT | 创建时间 |

### task_tool_calls（工具调用详情表）

| 列名 | 类型 | 说明 |
|------|------|------|
| id | TEXT PK | 调用 ID |
| step_id | TEXT FK | 关联 `task_steps.id`，级联删除 |
| plan_id | TEXT FK | 关联 `task_plans.id`，级联删除 |
| tool_name | TEXT | 工具名称 |
| request_json | TEXT | JSON，请求参数 |
| response_json | TEXT | JSON，返回结果 |
| status | TEXT | `success` / `error` / `timeout` |
| duration_ms | INTEGER | 执行耗时（毫秒） |
| created_at | TEXT | 创建时间 |

---

## 三、zvec 向量数据库

### 存储路径

`{workspace}/.aitool/rag/`

### Collection 结构

| Collection | 用途 | 字段 |
|-----------|------|------|
| `code` | 代码片段语义索引 | `filePath(STRING)`, `startLine(INT32)`, `endLine(INT32)` |
| `sessions_{sessionId}` | 对话轮次语义索引 | `sessionId(STRING)`, `turnId(INT32)`, `role(STRING)`, `timestamp(INT64)`, `content(STRING)` |

### 索引参数

- 索引类型: HNSW
- 度量方式: COSINE（余弦相似度）
- 数据类型: VECTOR_FP32
- Embedding 维度: 1536（OpenAI）或 2048（智谱）
- 分块策略: 每块 1000 行，重叠 100 行，在注释/空行/`}` 处断开

### RAG 调用链路

```
用户消息
    │
    ▼
ContextComposer.compose()
    │
    ├── MemoryRetriever.retrieve()
    │       └── RagService.searchConversation()  ← zvec 向量检索历史对话
    │
    ├── TopicDetector.detect()
    │       └── Embedding 余弦相似度匹配话题
    │
    └── ThreadManager（内存态话题管理）

LLM 生成回复后：
    │
    ▼
PostProcessor.process()
    │
    ├── RagService.indexConversation()  ← 本轮对话写入 zvec
    └── LLM 生成话题摘要 → 更新 ThreadManager
```

### 检索排序策略

`MemoryRetriever.retrieve()` 综合评分：
- 语义相似度 × 0.6
- 时间衰减 × 0.2
- 基础分 × 0.2

---

## 四、消息顺序保证机制

### 写入侧（实时对话）

时间线（单线程顺序执行）：

| 时刻 | 操作 | messages 表状态 |
|------|------|---------------|
| T1 | `addMessage(user)` | `[user(T1)]` |
| T2 | `addMessage(assistant, content="")` | `[user(T1), assistant(T2)]` |
| T3~T7 | `updateMessage(assistant.id, "好的，我来...")` | assistant.content 原地 UPDATE |
| T8 | `addMessage(tool, "Tool: bash")` | `[user(T1), assistant(T2), tool(T8)]` *(全量重写但保留时间戳)* |
| T9 | `updateMessage(assistant.id, content, toolResults)` | assistant.content + tool_results 原地 UPDATE |

### 读取侧（切换会话）

```
switchSession(id)
    → loadSession(id)
        → SELECT ... FROM messages
          WHERE conversation_id = ?
          ORDER BY created_at ASC  ← 按时间排序，与实时流一致
    → setMessages(msgs) → MessageBubble 按数组顺序渲染
```

因为 `created_at` 严格递增（T1 < T2 < T8），且 `saveSession` 全量重写时保留每条消息的原始时间戳，所以切换会话后的渲染顺序和实时对话完全一致。

---

## 五、关键代码路径

### SQLite 写入

| 操作 | 文件 | 方法 |
|------|------|------|
| 写入 user 消息 | `agent-service.ts:364-370` | `addMessage(user)` |
| 写入 assistant 消息 | `agent-service.ts:372-379` | `addMessage(assistant, content="")` |
| 流式更新 content | `agent-service.ts:547-552` | `updateMessage(assistant.id, content)` |
| 流式更新 tool_results | `agent-service.ts:561-569` | `updateMessage(assistant.id, content, toolResults)` |
| 写入 tool 消息 | `agent-service.ts:554-559` | `addMessage(tool)` |
| 加载历史消息 | `session-manager.ts:278-297` | `loadSession` → `ORDER BY created_at ASC` |
| 单条消息更新 | `session-manager.ts:302-318` | `updateMessage` → `UPDATE messages SET ...` |

### zvec 写入/检索

| 操作 | 文件 | 方法 |
|------|------|------|
| 初始化 RagService | `agent-service.ts:144-179` | `initialize()` |
| 索引本轮对话 | `rag-service.ts:213-227` | `indexConversation()` |
| 语义搜索历史 | `rag-service.ts:255-283` | `searchConversation()` |
| 上下文组装 | `context-composer.ts:40-110` | `compose()` |
| 记忆检索 | `memory-retriever.ts:20-72` | `retrieve()` |
