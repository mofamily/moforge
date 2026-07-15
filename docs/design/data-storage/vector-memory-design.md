# 对话记忆向量检索设计方案

## 1. 现状问题

当前 RAG 管线存在一个致命断点：zvec 向量检索能找到语义相关的历史对话轮次，但返回给 LLM 的是文档 ID（如 `turn_1_user`），而不是实际的对话文本。

### 断点定位

```
indexConversation()                     searchConversation()
    ↓                                       ↓
zvec 写入:                                  zvec 查询:
  vectors: embedding(content)  ✓            余弦相似度匹配  ✓
  fields:                             ┌─→ fields 中无 content 列
    sessionId  ✓                     │
    turnId     ✓                     │
    role       ✓                     │
    timestamp  ✓                     │
    content    ✗  ← 这里缺失          └─→ summary = r.id
                                         (文档 ID，不是原文！)
                                              ↓
                                    ContextComposer.buildMemorySection()
                                    "[历史参考，轮次 1] turn_1_user"
                                    ← LLM 收到无用信息
```

### 影响范围

- `MemoryRetriever.retrieve()` 返回的结果无法用于 LLM 上下文
- `ContextComposer.compose()` 注入的"历史记忆"是 ID 而非内容
- 语义搜索功能**形同虚设**

---

## 2. 设计方案

### 2.1 核心思路

zvec 的 `SESSION_FIELDS` 中增加 `content` 字段，在 `indexConversation` 时同时存储原文内容和向量嵌入。这样一次 zvec 查询就能同时获得向量相似度得分和原文内容。

### 2.2 数据模型变更

**SESSION_FIELDS（collection-manager.ts）**

```
变更前:
  sessionId(STRING), turnId(INT32), role(STRING), timestamp(INT64)

变更后:
  sessionId(STRING), turnId(INT32), role(STRING), timestamp(INT64), content(STRING)
```

**MemorySearchResult（rag-service.ts）**

```
变更前:                                  变更后:
  summary: r.id  (文档ID)                  summary: r.fields.content  (实际对话文本)
  score: 向量相似度                        score: 向量相似度
  turnId: 轮次ID                          turnId: 轮次ID
  role: user/assistant                    role: user/assistant
  timestamp: 时间戳                       timestamp: 时间戳
```

### 2.3 完整数据流

```
┌───────────────────────────────────────────────────────────────┐
│                    写入流程 (indexConversation)                  │
├───────────────────────────────────────────────────────────────┤
│                                                               │
│  ConversationTurn { turnId, role, content, timestamp }        │
│      │                                                        │
│      ├──► embeddingProvider.embed(content)                     │
│      │         ↓                                              │
│      │    1536/2048 维向量                                     │
│      │                                                        │
│      └──► zvec document:                                      │
│            id: "turn_1_user"                                  │
│            vectors: { embedding: [0.123, -0.456, ...] }       │
│            fields: {                                          │
│              sessionId: "20260709-xxx",                       │
│              turnId: 1,                                       │
│              role: "user",                                    │
│              timestamp: 1752000000000,                        │
│              content: "帮我创建一个目录"    ← 新增              │
│            }                                                  │
│                                                               │
└───────────────────────────────────────────────────────────────┘

┌───────────────────────────────────────────────────────────────┐
│                    查询流程 (searchConversation)                 │
├───────────────────────────────────────────────────────────────┤
│                                                               │
│  新用户消息: "之前创建的目录在哪里？"                            │
│      │                                                        │
│      ├──► embeddingProvider.embed(query)                       │
│      │         ↓                                              │
│      │    查询向量 [0.1, -0.4, ...]                            │
│      │                                                        │
│      ├──► zvec query (余弦相似度, topK=5)                       │
│      │         ↓                                              │
│      │    [                                                    │
│      │      { id: "turn_1_user", score: 0.92,                 │
│      │        fields: { content: "帮我创建一个目录", ... } },   │
│      │      { id: "turn_3_assistant", score: 0.78,            │
│      │        fields: { content: "目录已创建在...", ... } },    │
│      │    ]                                                   │
│      │                                                        │
│      ├──► MemoryRetriever.rankResults()                        │
│      │    综合评分 = 相似度×0.6 + 时间衰减×0.2 + 基础分×0.2      │
│      │         ↓                                              │
│      │    top 3 results                                       │
│      │                                                        │
│      └──► ContextComposer.buildMemorySection()                 │
│              ↓                                                │
│          "[历史参考，轮次 1] 帮我创建一个目录"                    │
│          "[历史参考，轮次 3] 目录已创建在 /workspace/xxx"         │
│              ↓                                                │
│          注入 LLM 上下文 ← 现在是有意义的内容了                   │
│                                                               │
└───────────────────────────────────────────────────────────────┘
```

### 2.4 与 SQLite 的分工

| 维度 | SQLite (sessions.db) | zvec (.aitool/rag/) |
|------|---------------------|---------------------|
| 存储内容 | 完整消息文本 + 元数据 + 任务计划 | 向量嵌入 + 对话文本副本 + 元数据 |
| 查询方式 | `ORDER BY created_at ASC`（精确排序） | 余弦相似度（语义搜索） |
| 用途 | 切换会话时精确回放完整对话 | 新对话中检索语义相关的历史记忆 |
| 文本范围 | 完整对话（不截断） | 前 2000 字符（用于 embedding） |

**为什么 zvec 需要存一份 content？**
zvec 的语义搜索需要返回原文内容才能注入 LLM 上下文。如果只存向量不做内容字段，就需要二次查询 SQLite 拼接，增加 IO 开销和复杂度。在实践中，2000 字符的原文副本存储开销远小于向量本身（1536 维 × 4 字节 = 6KB per vector）。

### 2.5 向量相似度计算

```
余弦相似度 = cos(θ) = (A · B) / (||A|| × ||B||)

其中:
  A = 用户新消息的 embedding 向量 (1536/2048 维)
  B = 历史对话轮次的 embedding 向量 (1536/2048 维)

结果范围: [-1, 1]，越接近 1 表示越相似
zvec 索引类型: HNSW (分层可导航小世界图)
度量方式: COSINE
```

---

## 3. 实现计划

### 3.1 文件改动清单

| 文件 | 改动 |
|------|------|
| `packages/core/src/rag/collection-manager.ts` | `SESSION_FIELDS` 增加 `content(STRING)` 字段 |
| `packages/core/src/rag/rag-service.ts` | `indexConversation`: fields 中写入 content；`searchConversation`: summary 读取 `r.fields.content` |

### 3.2 具体改动

**collection-manager.ts:38-43**
```typescript
const SESSION_FIELDS: FieldDef[] = [
  { name: "sessionId", dataType: ZVecDataType.STRING },
  { name: "turnId", dataType: ZVecDataType.INT32 },
  { name: "role", dataType: ZVecDataType.STRING },
  { name: "timestamp", dataType: ZVecDataType.INT64 },
  { name: "content", dataType: ZVecDataType.STRING },  // 新增
];
```

**rag-service.ts:234-243**（indexConversation -> fields）
```typescript
fields: {
  sessionId,
  turnId: doc.turnId,
  role: doc.role,
  timestamp: doc.timestamp,
  content: turn.content,  // 新增：写入原文
} as Record<string, string | number>,
```

**rag-service.ts:273-274**（searchConversation -> summary）
```typescript
summary: (r.fields.content as string) || "",
```

### 3.3 兼容性

- 旧 zvec collection 不受影响（`SESSION_FIELDS` 仅在 `getOrCreate` 新 collection 时生效）
- 旧数据集合缺少 `content` 字段，查询时 `r.fields.content` 为 `undefined`，fallback 为空字符串
- 如需迁移旧数据，可删除 `{workspace}/.aitool/rag/sessions_*` 目录后重启（对话重新索引）

---

## 4. 验证方案

### 4.1 单元测试

在 `rag-e2e.test.ts` 中增加场景：

1. 索引 2 轮对话
2. 用语义相关的问题搜索
3. 断言返回的 `summary` 字段包含实际对话文本
4. 断言相似度得分 > 0.5

### 4.2 集成验证

1. 启动 Web Server
2. 发送消息 A："帮我创建一个名为 hello 的目录"
3. 发送消息 B（无关话题）："今天天气怎么样"
4. 发送消息 C："之前我创建的那个 hello 目录在哪？"
5. 检查 LLM 是否引用了消息 A 的内容
