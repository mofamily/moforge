# 数据存储架构设计

Feature Name: data-storage
Updated: 2026-07-01

## Description

梳理项目中所有数据存储层设计，包括 SQLite 会话持久化、Zvec 向量数据库、配置文件、内存缓存等。涵盖 TypeScript 和 Java 双技术栈的实现差异，为后续数据模型调整和功能扩展提供基准。

## Architecture Overview

```mermaid
graph TD
    subgraph "Application Layer"
        CLI["CLI (chat-loop)"]
        Web["Web (Pinia Store)"]
        Desktop["Desktop (localStorage + Pinia)"]
    end

    subgraph "Agent Core"
        AL["AgentLoop (this.messages[])"]
        CC["ContextComposer"]
        TM["ThreadManager (memory)"]
        RS["RagService"]
    end

    subgraph "Embedded Storage"
        DB["SQLite\n~/.ai-coding-tool/sessions.db"]
        ZV["Zvec\n.aitool/rag/code/\n.aitool/rag/sessions_<id>/"]
    end

    subgraph "File Storage"
        CFG["config.json\n~/.ai-coding-tool/config.json"]
        RC[".aitoolrc\nproject-root/.aitoolrc"]
        LOG["operations.log\n~/.ai-coding-tool/operations.log"]
        HIST["history\n~/.ai-coding-tool/history"]
    end

    CLI --> DB
    Web --> DB
    Desktop --> DB
    AL --> RS
    RS --> ZV
    TM --> CC
    CC --> AL
    CLI --> HIST
    Web --> CFG
    Desktop --> CFG
    AL --> LOG
```

## 1. SQLite — 会话持久化

### 1.1 基本信息

| 属性 | TypeScript | Java |
|------|-----------|------|
| 文件路径 | `~/.ai-coding-tool/sessions.db` | 相同 |
| 驱动 | `better-sqlite3` (同步) | `org.xerial:sqlite-jdbc` (JDBC) |
| 连接模式 | 全局单例 `this.db`，进程内复用 | 每次操作 `getConnection()` 新建连接，用完关闭 |
| 日志模式 | WAL (`PRAGMA journal_mode=WAL`) | 相同 |
| 外键 | 启用 (`PRAGMA foreign_keys=ON`) | 相同 |
| 代码位置 | `packages/core/src/session/session-manager.ts` (311行) | `ai-tool-core/.../session/SessionManager.java` (422行) |

### 1.2 Schema（实际代码 vs 设计文档）

**实际代码中的 Schema**（`session-manager.ts:58-80`）:

```sql
CREATE TABLE IF NOT EXISTS conversations (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    project_path TEXT NOT NULL DEFAULT '',
    model       TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id              TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role            TEXT NOT NULL,
    content         TEXT NOT NULL DEFAULT '',
    tool_calls      TEXT,                -- JSON 序列化的工具调用数组
    tool_results    TEXT,                -- JSON 序列化的工具结果数组
    tokens          INTEGER DEFAULT 0,   -- 估算值: content.length / 3.5
    created_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_conv
    ON messages(conversation_id, created_at);
```

> **设计文档对比**：主 `design.md:441-466` 使用 `title` 而非 `name`、`project_path` 无 DEFAULT、无 `ON DELETE CASCADE`，且有未实现的 `config` 表。本文档以实际代码为准。

### 1.3 数据模型

```typescript
interface SessionMeta {
  id: string;            // 时间戳+随机格式: 20260701-150705-a3b2c1
  name: string;          // 如 "会话 1"
  projectPath: string;   // 工作空间路径，如 /tmp/workspace-2026-07-01T15-30-00
  model: string;         // 如 "deepseek-chat"
  createdAt: string;     // ISO 8601
  updatedAt: string;     // ISO 8601
  messageCount: number;  // 计算字段，由 LEFT JOIN + COUNT 动态计算
}

interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: ToolCall[];   // 序列化为 JSON 存入 tool_calls 字段
  tool_call_id?: string;
}
```

### 1.4 完整 SQL 操作集

```sql
-- ==========================================
-- DDL
-- ==========================================

-- 建表（已在 initSchema() 中执行）
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    project_path TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    tool_calls TEXT,
    tokens INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_conv
    ON messages(conversation_id, created_at);

-- ==========================================
-- CRUD
-- ==========================================

-- 列出所有会话（含消息数，按更新时间倒序）
SELECT c.*, COUNT(m.id) AS message_count
FROM conversations c
LEFT JOIN messages m ON m.conversation_id = c.id AND m.role = 'user'
GROUP BY c.id
ORDER BY c.updated_at DESC;

-- Upsert 会话（保留原有 created_at）
-- 实际实现：先 SELECT 查已有记录，再 INSERT OR REPLACE（两步在同一事务内）
-- 以下为等价单 SQL 写法，供参考：
INSERT OR REPLACE INTO conversations (id, name, project_path, model, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?);

-- 保存消息（事务内：先删旧消息，再批量插入）
BEGIN TRANSACTION;
DELETE FROM messages WHERE conversation_id = ?;
INSERT INTO messages (id, conversation_id, role, content, tool_calls, tokens, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?);
-- ... 循环插入 ...
COMMIT;

-- 加载会话全部消息（按时间升序）
SELECT role, content, tool_calls, tokens, created_at
FROM messages
WHERE conversation_id = ?
ORDER BY created_at ASC;

-- 删除会话（CASCADE 自动删除关联消息）
DELETE FROM conversations WHERE id = ?;

-- 获取单个会话元数据
SELECT c.*, COUNT(m.id) AS message_count
FROM conversations c
LEFT JOIN messages m ON m.conversation_id = c.id
WHERE c.id = ?
GROUP BY c.id;

-- 全局搜索会话（按名称或消息内容）
SELECT DISTINCT c.*, COUNT(m.id) AS message_count
FROM conversations c
LEFT JOIN messages m ON m.conversation_id = c.id
WHERE c.name LIKE ? OR m.content LIKE ?
GROUP BY c.id
ORDER BY c.updated_at DESC;

-- ==========================================
-- 维护
-- ==========================================

-- 清理超旧的会话（示例：清理 90 天前的）
DELETE FROM conversations WHERE updated_at < datetime('now', '-90 days');

-- 查看数据库大小
SELECT page_count * page_size AS size_bytes FROM pragma_page_count(), pragma_page_size();

-- 重建索引优化
REINDEX idx_messages_conv;
```

### 1.5 写路径（何时触发持久化）

| 场景 | 触发位置 | 说明 |
|------|---------|------|
| CLI 退出/切换会话 | `cli/chat-loop.ts autoSave()` | `/exit`、切换会话、Ctrl+C 时 |
| Web 新消息到来 | `web/server/agent-service.ts addMessage()` | 每次消息更新时实时写入 |
| Web 创建会话 | `web/server/routes/session.ts POST` | REST API 创建时 |
| Server 创建会话 | `server/routes/sessions.ts POST` | 独立 server 模式 |

### 1.6 TS vs Java 差异

| 维度 | TypeScript | Java |
|------|-----------|------|
| ID 生成 | 时间戳+随机: `20260701-150705-a3b2c1` | `UUID.substring(0,12)` |
| tool_calls 持久化 | 完整 JSON 序列化 | 暂不持久化 (传 null) |
| Token 估算 | `Math.ceil(content.length / 3.5)` | 相同 |
| WAL 设置 | 构造时一次性执行 | 每次 getConnection() 重新执行 |
| 事务 | `db.transaction()` 回调 | 手动 `conn.setAutoCommit(false)` / `commit()` |
| 错误处理 | try-catch 静默 | 异常向上传播 |

---

## 2. Zvec — 向量数据库 (RAG)

### 2.1 基本信息

| 属性 | TypeScript | Java |
|------|-----------|------|
| 存储位置 | `<workspace>/.aitool/rag/` | 无持久化 (ConcurrentHashMap 内存) |
| 驱动 | `@zvec/zvec` v0.5.0 嵌入式 | 无 |
| 索引算法 | HNSW + COSINE | 无 (遍历 + Cosine) |
| 向量维度 | 1536 (text-embedding-3-small) | 构造时固定 |
| 代码位置 | `packages/core/src/rag/` | `ai-tool-core/.../rag/VectorStore.java` (78行) |

### 2.2 Code Collection

```yaml
名称: code
描述: 项目代码文件的语义索引
磁盘路径: .aitool/rag/code/

Schema:
  vectors:
    - name: embedding
      type: VECTOR_FP32
      dimension: 1536
      index: { type: HNSW, metric: COSINE }
  fields:
    - filePath:  STRING    # 相对于 workspace 的路径，如 "src/agent/agent-loop.ts"
    - startLine: INT32     # chunk 起始行号
    - endLine:   INT32     # chunk 结束行号

写入参数:
  chunk_size:   1000 字符
  chunk_overlap: 100 字符
  max_file_size: 200 KB
  batch_size:    20 文件/批
  分界点:       空行、注释行、} 处断开
  去重策略:     基于 mtime 跳过未修改文件

查询参数:
  topK:        10 (内部先取 topK*2 再按 score 过滤)
  min_score:   0.3
  支持过滤:    fileTypes (文件扩展名)
```

### 2.3 Sessions Collections

```yaml
名称: sessions_<sessionId>
描述: 单个会话的对话轮次向量索引（每个会话一个独立 Collection）
磁盘路径: .aitool/rag/sessions_<sessionId>/

Schema:
  vectors:
    - name: embedding
      type: VECTOR_FP32
      dimension: 1536
      index: { type: HNSW, metric: COSINE }
  fields:
    - sessionId: STRING    # 所属会话 ID
    - turnId:    INT32     # 对话轮次编号
    - role:      STRING    # "user" | "assistant"
    - timestamp: INT64     # Unix 毫秒时间戳
    - content:   STRING    # 对话原文内容

写入时机: Agent 每轮完整回复后 (agent-loop.ts indexTurnMemory)
写入内容: { content: join(turns[].user + turns[].assistant), meta: { turnId, role, timestamp } }
查询参数: topK=5, min_score 不限制 (排序取 topK)
```

### 2.4 Embedding 配置

| 项目 | TS 版 | Java 版 |
|------|-------|---------|
| Provider 接口 | `EmbeddingProvider.embed(texts: string[])` | 无独立接口 |
| 默认实现 | `OpenAIEmbeddingProvider` | 无 |
| API 端点 | `POST /v1/embeddings` (OpenAI 兼容) | 无 |
| 默认模型 | `text-embedding-3-small` (1536维) | 无 |
| 智谱特殊处理 | `/embeddings` 路径, 2048维 | 无 |
| 本地模型预留 | `LocalEmbeddingProvider` (未实现) | 无 |

### 2.5 数据流

```
┌─ indexDirectory(dirPath) ─────────────────────────────────────┐
│  scanFiles(dir) → BATCH_SIZE=20 分批                           │
│    → >200KB 跳过 | .git/node_modules 跳过 | 未修改(mtime) 跳过  │
│    → chunkFile(content, 1000, 100)                             │
│    → embeddingProvider.embed(texts[])                          │
│    → collectionManager.insert("code", docs)                    │
└────────────────────────────────────────────────────────────────┘

┌─ search(query, topK=10) ──────────────────────────────────────┐
│  embeddingProvider.embed([query]) → queryVec                   │
│  collectionManager.query("code", queryVec, topK*2)             │
│    → filter score >= 0.3                                       │
│    → filter fileTypes (if specified)                           │
│    → take topK → SearchResult[]                                │
└────────────────────────────────────────────────────────────────┘

┌─ indexConversation(sessionId, turns[]) ────────────────────────┐
│  turns.map(t => t.content)                                     │
│  embeddingProvider.embed(texts)                                │
│  collectionManager.insert("sessions_<sessionId>", docs)        │
└────────────────────────────────────────────────────────────────┘
```

### 2.6 Java 版差异

| 维度 | TypeScript | Java |
|------|-----------|------|
| 持久化 | zvec 磁盘文件 (WAL) | 无持久化，进程退出即丢失 |
| 存储结构 | HNSW 索引（近似近邻搜索） | ConcurrentHashMap（全量遍历） |
| 相似度 | COSINE (zvec 内置) | 手动 Cosine 计算 |
| 扩展性 | 支持百万级向量 | 受限于 JVM 堆内存 |
| 多 Collection | 支持 | 全局单一 store |

---

## 3. 配置文件存储

### 3.1 全局 LLM 配置

| 属性 | 值 |
|------|-----|
| 路径 | `~/.ai-coding-tool/config.json` |
| 代码位置 | `packages/core/src/config/config-persistence.ts` (123行) |
| 读写类 | `ConfigPersistence` (单例 `configStore`) |
| 加密 | API Key 使用 AES-256-GCM 加密存储（密钥由 hostname + username 通过 PBKDF2 派生，本地绑定） |

**API Key 加密流程**:
```
保存: 明文 ak (非 ollama, 不含 ':') → encryptApiKey(ak) → "iv:authTag:encrypted" (hex) → 写入 config.json
加载: config.json → 非 ollama 且含 ':' → decryptApiKey() → 明文 ak → 加载到内存
兼容: ollama 或 不含 ':' 的旧版明文 → 不解密，直接使用
```

**默认 Provider 列表**（Web 版含 4 个，CLI 版含 2 个）:

| Provider ID | Base URL | Model | 适用端 |
|-------------|----------|-------|--------|
| deepseek | `https://api.deepseek.com/v1` | deepseek-chat | CLI / Web |
| ollama | `http://localhost:11434/v1` | qwen2.5:7b | CLI / Web |
| qwen | `https://dashscope.aliyuncs.com/compatible-mode/v1` | qwen-plus | Web |
| zhipu | `https://open.bigmodel.cn/api/paas/v4` | glm-4 | Web |

**API Key 加密流程**:
```
保存: 明文 ak → encryptApiKey(ak) → "iv:encrypted:tag" → 写入 config.json
加载: config.json → 检测包含 ":" → decryptApiKey() → 明文 ak → 加载到内存
兼容: 不含 ":" 的旧版明文 ak → 不解密，直接使用
```

### 3.2 项目规则配置

| 属性 | 值 |
|------|-----|
| 路径 | `<project>/.aitoolrc` (优先)、`.cursorrules`、`.aitoolrules` |
| 代码位置 | `packages/core/src/context/project-context.ts` (loadAitoolrc) |
| 格式 | `# Section` 结构化文本 |

```ini
# Behavior
Respond in Chinese
Always use TypeScript strict mode

# Security
allowed_commands = git, npm, node, python, go, cargo
allowed_paths = src/, packages/

# Settings
model = deepseek-chat

# MCP Servers
mcp_servers:
  playwright: npx -y @playwright/mcp
  filesystem: npx -y @anthropic/mcp-filesystem
```

### 3.3 前端配置差异

| 端 | 存储方式 | Key | 同步机制 |
|----|---------|-----|---------|
| Web | Pinia Store → REST API → config.json | 无本地 key | 通过 `/api/config` GET/PUT |
| Desktop | localStorage | `aitool-config` | 直接读写 localStorage |
| Desktop (会话) | localStorage | `aitool-sessions` | 会话元数据列表 |

---

## 4. 其他存储

### 4.1 CLI 命令历史

| 属性 | 值 |
|------|-----|
| 路径 | `~/.ai-coding-tool/history` |
| 格式 | 纯文本，每行一条命令，去重 |
| 上限 | 最多保留 500 条 |
| 代码位置 | `packages/cli/src/chat-loop.ts:47-80` |

### 4.2 安全操作日志

| 属性 | 值 |
|------|-----|
| 路径 | `~/.ai-coding-tool/operations.log` |
| 格式 | `[timestamp] [tool] [OK/FAIL] params=xxx output=xxx` |
| 代码位置 | `packages/core/src/security/security-manager.ts` |

### 4.3 ThreadManager（内存上下文线程）

| 属性 | 值 |
|------|-----|
| 存储位置 | 进程内存，不持久化 |
| 代码位置 | `packages/core/src/context/thread-manager.ts` (96行) |

```typescript
class ThreadManager {
  threads: Map<sessionId, ConversationThread[]>;
  keyFacts: Map<sessionId, KeyFact[]>;
  turnToThread: Map<sessionId, Map<turnId, threadId>>;
}

interface ConversationThread {
  id: string;
  name: string;
  summary: string;
  parentThreadId?: string;
  turnIds: number[];
  keyFacts: KeyFact[];
  status: 'active' | 'archived';
  createdAt: number;          // Unix 毫秒时间戳
  updatedAt: number;
}
```

由 `ContextComposer` 和 `PostProcessor` 在 Agent 循环中维护，用于多轮对话的上下文分片管理。

### 4.4 AgentLoop 内部状态

| 属性 | 说明 |
|------|------|
| `this.messages[]` | 当前会话的完整消息数组（内存） |
| `this.turnCounter` | 当前轮次计数 |
| `this.workspacePath` | 当前工作空间路径 |
| `this.state` | `{ status: 'idle'|'running'|'error' }` |

### 4.5 Web Server 会话内存状态

| Map | 说明 |
|-----|------|
| `sessionAgents: Map<sessionId, AgentLoop>` | 复用 AgentLoop 实例，同一会话多轮共用，维持 `this.messages` 上下文 |
| `sessionConfigKeys: Map<sessionId, string>` | 检测配置变更，key 变化时重建 agent |
| `providerCache: Map<key, LLMProvider>` | LLM Provider 实例缓存 |
| `threadManagers: Map<sessionId, ThreadManager>` | 每个会话独立的 ThreadManager |
| `contextComposers: Map<sessionId, ContextComposer>` | 每个会话独立的上下文组装器 |
| `pendingConfirmations: Map<id, {resolve, sessionId}>` | 危险操作等待用户确认 |

---

## 5. 缺失项 & 待完善

| 优先级 | 项目 | 说明 |
|--------|------|------|
| HIGH | Java 版 tool_calls 持久化 | Java SessionManager 暂未存储工具调用信息，功能不完整 |
| HIGH | Java 版向量持久化 | 当前全内存存储，重启丢失，需接入嵌入式向量库或 zvec |
| HIGH | SQLite `config` 表 | 主设计文档有定义但未实现（config 仍为 JSON 文件），需决定是否迁移到 SQLite |
| MEDIUM | zvec 全局 sessions Collection | `initialize()` 创建了 `sessions` Collection 但从未被 `insert`/`query`，实际全部使用 `sessions_<sessionId>` |
| MEDIUM | 消息 id 字段 | 代码中从 `m.id` 读取但写入时不保证每消息有 id，CLI 端不传 id |
| MEDIUM | Token 计数精度 | 当前 `len/3.5` 估算粗糙，可改用 tiktoken 精确计算 |
| MEDIUM | 会话导出格式 | exportSession 是 JSON 文件，但导出路径未做安全校验 |
| MEDIUM | zvec 文档计数 | `getStats()` 返回 docCount=0（zvec 不暴露此 API），需自行维护计数器 |
| MEDIUM | clearIndex 只清理 code | 当前只删除重建 `code` Collection，不清理 `sessions_*`，长期运行会积累磁盘占用 |
| LOW | ThreadManager 持久化 | ConversationThread 和 KeyFacts 全在内存，重启丢失，影响长期对话连续性 |
| LOW | CLI 历史文件 | 无文件大小限制（仅条数限制 500），长命令可能使文件膨胀 |
| LOW | Web 缓存 | 前端 Pinia Store 未做本地缓存，刷新页面后需从 API 重新加载 |

---

## 6. 改进建议

1. **统一 ID 生成** — CLI/Web/Server 三端统一调用 `SessionManager.generateId()`，确保所有消息有唯一 id
2. **SQLite config 表** — 将 `config.json` 的 provider 配置迁移到 SQLite `config` 表，统一数据管理
3. **ThreadManager 持久化** — 将 ConversationThread 存储在 SQLite 新表或 JSON 文件中，支持跨重启复用
4. **Java zvec 集成** — 在 Java 端引入嵌入式向量存储（如 JVector、Lucene HNSW），替代当前内存方案
5. **Token 精确计数** — 集成 `tiktoken` (TS) 或 `jtokkit` (Java) 进行精确 token 估算
6. **数据迁移框架** — 添加版本化 schema migration 机制，避免手动改表
7. **zvec sessions 清理** — `clearIndex()` 需同时清理 `sessions_*` Collection，或移除 `initialize()` 中未使用的全局 `sessions` Collection

---

## 7. 文件清单

| 文件路径 | 职责 |
|---------|------|
| `packages/core/src/session/session-manager.ts` | TS SQLite 会话持久化 |
| `packages/core/src/rag/rag-service.ts` | RAG 核心服务层 |
| `packages/core/src/rag/collection-manager.ts` | zvec Collection 管理 |
| `packages/core/src/rag/embedding-provider.ts` | Embedding 接口与 OpenAI 实现 |
| `packages/core/src/rag/chunker.ts` | 文件/文本分块逻辑 |
| `packages/core/src/config/config-persistence.ts` | 全局配置读写 (config.json) |
| `packages/core/src/context/project-context.ts` | 项目规则 (.aitoolrc) 加载 |
| `packages/core/src/context/thread-manager.ts` | 对话线程管理 (内存) |
| `packages/core/src/security/security-manager.ts` | 安全日志 + API Key 加密 |
| `packages/cli/src/chat-loop.ts` | CLI 历史文件 + 自动保存 |
| `packages/web/server/src/routes/config.ts` | Web 端配置 REST API |
| `packages/web/server/src/routes/session.ts` | 会话 REST API + 工作空间初始化 |
| `packages/web/src/stores/settings.ts` | Web 前端设置 Pinia Store |
| `packages/web/src/stores/chat.ts` | Web 聊天消息 Pinia Store |
| `packages/desktop/src/composables/useConfig.ts` | Desktop localStorage 持久化 |
| `ai-tool-core/.../session/SessionManager.java` | Java SQLite 会话持久化 |
| `ai-tool-core/.../rag/VectorStore.java` | Java 内存向量存储 |
| `ai-tool-core/.../rag/RagService.java` | Java RAG 服务层 |
| `ai-tool-core/.../config/ConfigPersistence.java` | Java 全局配置读写 |

## References

- [^1]: `packages/core/src/session/session-manager.ts` — TS SQLite 实现
- [^2]: `packages/core/src/rag/rag-service.ts` — TS RAG 服务
- [^3]: `packages/core/src/rag/collection-manager.ts` — zvec 封装
- [^4]: `packages/core/src/config/config-persistence.ts` — 配置持久化
- [^5]: `ai-tool-core/.../session/SessionManager.java` — Java SQLite 实现
- [^6]: `ai-tool-core/.../rag/VectorStore.java` — Java 向量存储
- [^7]: `/design/ai-coding-tool/design.md:437-466` — 现有设计文档 SQLite 部分（部分过时）
- [^8]: `/design/zvec-rag-integration/design.md` — zvec RAG 集成设计
