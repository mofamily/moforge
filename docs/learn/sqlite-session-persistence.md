# SQLite 会话持久化 - 学习文档

Updated: 2026-06-24

## 背景

AI 编程工具最初使用 JSON 文件存储对话历史 (`~/.ai-coding-tool/sessions/{id}.json`)。虽然能工作，但设计文档要求使用 SQLite 以获得更好的查询能力和并发支持。本次迁移将两个技术栈（TypeScript + Java）的会话存储从 JSON 文件迁移到 SQLite 数据库。

## 从 JSON 文件到 SQLite 的迁移

### JSON 文件方案的问题

- **无结构化查询**：无法按时间、项目、关键词搜索历史
- **无并发支持**：同时读写可能导致数据损坏
- **性能瓶颈**：大文件（长对话历史）读写效率低
- **内存占用**：读入整个文件再解析，大文件可能 OOM

### SQLite 方案的优势

- **结构化查询**：SQL 支持按任意字段搜索、过滤、排序
- **并发支持**：WAL（Write-Ahead Logging）模式支持读写并发
- **单文件存储**：无需额外数据库服务，适合桌面应用
- **ACID 事务**：原子性保证数据一致性

## 技术选型

### TypeScript: better-sqlite3

- 同步 API，性能优异（C++ 原生模块）
- 兼容 Node.js 20+
- 支持 WAL 模式
- 内置事务支持

```bash
npm install better-sqlite3 @types/better-sqlite3
```

### Java: SQLite JDBC (org.xerial)

- JDBC 标准接口，与 Java 生态无缝集成
- 纯 Java 实现，无原生依赖
- 支持 WAL 模式
- Maven Central 可用

```xml
<dependency>
    <groupId>org.xerial</groupId>
    <artifactId>sqlite-jdbc</artifactId>
    <version>3.45.3.0</version>
</dependency>
```

## 数据库表设计

```sql
-- 会话元数据表
CREATE TABLE conversations (
    id TEXT PRIMARY KEY,          -- 会话唯一标识 (YYYYMMDD-HHMMSS-随机)
    name TEXT NOT NULL,           -- 会话名称
    project_path TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,     -- ISO 8601 时间戳
    updated_at TEXT NOT NULL
);

-- 消息数据表 (外键关联到 conversations)
CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,           -- system | user | assistant | tool
    content TEXT NOT NULL DEFAULT '',
    tool_calls TEXT,              -- JSON 格式的工具调用信息
    tokens INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
);

-- 索引：加速按会话和时间的查询
CREATE INDEX idx_messages_conv ON messages(conversation_id, created_at);
```

## 实现要点

### 1. WAL 模式

```typescript
// TypeScript
this.db.pragma('journal_mode = WAL');
```

```java
// Java
stmt.execute("PRAGMA journal_mode=WAL");
```

WAL 模式允许读操作不阻塞写操作，适合频繁读写的场景。

### 2. 外键级联删除

```sql
PRAGMA foreign_keys = ON;
-- ...
REFERENCES conversations(id) ON DELETE CASCADE
```

删除会话时自动删除关联的所有消息，保证数据一致性。

### 3. 事务批量插入

保存会话时使用事务包裹，在 Python/Node.js 中可以提高 100x+ 性能：

```typescript
// TypeScript: better-sqlite3 的 transaction() API
const upsertConv = this.db.transaction(() => {
    // 更新会话元数据
    this.db.prepare('INSERT OR REPLACE INTO conversations ...').run(...);
    // 批量插入消息
    for (const m of messages) {
        insertMsg.run(...);
    }
});
upsertConv();
```

```java
// Java: conn.setAutoCommit(false) + conn.commit()
conn.setAutoCommit(false);
try {
    // ... 批量操作 ...
    conn.commit();
} catch (Exception e) {
    conn.rollback();
}
```

### 4. 兼容性：导出/导入 JSON

为了向后兼容，保留 `exportSession()` / `importSession()` 方法，数据格式与旧版 JSON 文件兼容：

```json
{
  "id": "20260624-120000-a1b2c3",
  "name": "Session ...",
  "createdAt": "2026-06-24T12:00:00.000Z",
  "updatedAt": "2026-06-24T12:30:00.000Z",
  "messages": [...],
  "messageCount": 42
}
```

## 安全注意事项

1. **数据库文件权限**：`~/.ai-coding-tool/sessions.db` 继承目录权限（通常 755/644）
2. **API Key 安全**：对话历史中的 API Key 已经在 `ConfigPersistence` 中加密存储，不写入 session 表
3. **注入防护**：所有 SQL 使用参数化查询（`?` 占位符），无 SQL 注入风险

## 相关文件

| 技术栈 | 文件 |
|--------|------|
| TypeScript | `packages/core/src/session/session-manager.ts` |
| TypeScript | `packages/cli/src/chat-loop.ts` (集成侧) |
| Java | `ai-tool-core/src/main/java/com/aitool/core/session/SessionManager.java` |
| Java | `ai-tool-cli/src/main/java/com/aitool/cli/ChatLoop.java` (集成侧) |

## 参考

- [better-sqlite3 文档](https://github.com/WiseLibs/better-sqlite3)
- [SQLite WAL Mode](https://www.sqlite.org/wal.html)
- [SQLite JDBC Driver](https://github.com/xerial/sqlite-jdbc)
