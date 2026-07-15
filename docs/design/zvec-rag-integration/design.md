# zvec 向量搜索集成 — 技术设计

Feature Name: zvec-rag-integration
Updated: 2026-06-26

> **⚠️ 双栈实现说明（2026-07-13 补充）**
> 本文档描述的是 **TS 端**（`packages/core/src/rag/`，使用 `@zvec/zvec` 原生向量库）的设计，TS 端已按本文落地。
> **Java 端（`ai-tool-core`）未使用 zvec**，而是自研轻量 `VectorStore`（`ConcurrentHashMap` + 余弦相似度，`ai-tool-core/.../rag/VectorStore.java`），并新增 `OpenAICompatibleEmbeddingProvider` 真实调用各服务商 `/embeddings` 端点（Ollama 无 embedding 时跳过）。
> Java 端 RAG 能力对照见 `ai-tool-core/.../rag/RagService.java` 与 `AgentLoopImpl.setRagService()`。
> 两侧的**语义检索概念一致**（分块 → embedding → 余弦检索），仅向量存储引擎不同（zvec HNSW vs Java 内存索引）。

## Description

在 `@ai-tool/core` 中集成 `@zvec/zvec` 嵌入式向量数据库，为 AI Agent 提供语义代码检索和会话记忆能力。通过新增 `RagService` 服务层和 `rag_search` 工具，使 Agent 能通过自然语言搜索代码库，突破现有 `grep`/`glob` 只能关键词匹配的限制。

## Architecture

```mermaid
graph TD
    subgraph "Agent Loop"
        AL["AgentLoop.run()"]
    end

    subgraph "Tool Registry"
        TR["ToolRegistry"]
        RS["rag_search tool"]
        FS["file_tools"]
        GS["grep_tool"]
    end

    subgraph "RagService"
        RSI["indexDirectory()"]
        RSS["search()"]
        RSIC["indexConversation()"]
        RSSC["searchConversation()"]
    end

    subgraph "Embedding"
        EP["EmbeddingProvider interface"]
        OE["OpenAIEmbeddingProvider"]
        LE["LocalEmbeddingProvider"]
    end

    subgraph "zvec Storage"
        CC["Code Collection\n.aitool/rag/code/"]
        SC["Session Collection\n.aitool/rag/sessions/"]
    end

    AL -->|invokes| TR
    TR --> RS
    TR --> FS
    TR --> GS
    RS -->|uses| RSS
    RS -->|uses| RSI
    RSI -->|embeds via| EP
    RSS -->|embeds via| EP
    RSIC -->|embeds via| EP
    RSSC -->|embeds via| EP
    EP --> OE
    EP --> LE
    RSI -->|stores in| CC
    RSIC -->|stores in| SC
    RSS -->|queries| CC
    RSSC -->|queries| SC
```

## Components and Interfaces

### 1. RagService (`packages/core/src/rag/rag-service.ts`)

核心服务层，封装所有 zvec 操作。

```
class RagService {
  constructor(workspacePath: string, embeddingProvider: EmbeddingProvider)
  initialize(): Promise<void>
  indexDirectory(dirPath: string, options: IndexOptions): Promise<IndexStats>
  search(query: string, topK: number, options?: SearchOptions): Promise<SearchResult[]>
  indexConversation(sessionId: string, turns: ConversationTurn[]): Promise<void>
  searchConversation(sessionId: string, query: string, topK: number): Promise<SearchResult[]>
  clearIndex(collectionName: string): Promise<void>
  getStats(): Promise<CollectionStats[]>
}
```

**IndexOptions:**
```
{
  extensions?: string[]       // 文件类型过滤，默认常用代码文件
  maxFileSize?: number        // 最大文件大小，默认 200KB
  chunkSize?: number          // 分块大小 (tokens)，默认 1000
  chunkOverlap?: number       // 分块重叠 (tokens)，默认 100
  forceReindex?: boolean      // 强制重建索引
}
```

**SearchResult:**
```
{
  filePath: string            // 相对于工作区的路径
  startLine: number           // 片段起始行
  endLine: number             // 片段结束行
  content: string             // 匹配片段内容
  score: number               // 余弦相似度 0-1
}
```

### 2. EmbeddingProvider (`packages/core/src/rag/embedding-provider.ts`)

```
interface EmbeddingProvider {
  embed(texts: string[]): Promise<number[][]>
  readonly dimension: number
  readonly model: string
}

class OpenAIEmbeddingProvider implements EmbeddingProvider {
  constructor(baseURL: string, apiKey: string, model?: string)
}

class LocalEmbeddingProvider implements EmbeddingProvider {
  constructor()
}
```

`OpenAIEmbeddingProvider` 使用兼容 OpenAI API 的 `/v1/embeddings` 端点。`LocalEmbeddingProvider` 为后续预留，可用 `@xenova/transformers` 等本地模型实现。

### 3. rag_search Tool (`packages/core/src/tools/rag-tool.ts`)

```
function createRagTool(ragService: RagService): Tool
```

注册为 ToolRegistry 中的标准工具，Agent 可自由调用。

### 4. zvec Collection 管理 (`packages/core/src/rag/collection-manager.ts`)

```
class CollectionManager {
  constructor(basePath: string)
  getOrCreate(name: string, dimension: number): Collection
  get(name: string): Collection | null
  drop(name: string): Promise<void>
  optimize(name: string): Promise<void>
}
```

封装 zvec Native Addon 的 Collection 生命周期。zvec 的 `ZVecCreateAndOpen` 是同步调用，需用 worker_threads 避免阻塞事件循环。

### 5. 与 AgentLoop 集成

`AgentLoop` 构造时接收可选的 `RagService`:

```
interface AgentLoopConfig {
  provider: LLMProvider
  toolRegistry: ToolRegistry
  model: string
  maxTurns: number
  toolTimeout: number
  ragService?: RagService        // 新增
}
```

当 `ragService` 存在时，AgentLoop 在每轮对话前自动检索相关历史轮次注入 prompt。

## Data Models

### Code Chunk

```
{
  id: string                    // "file_path#L10-L50"
  filePath: string              // "src/agent/agent-loop.ts"
  startLine: number             // 10
  endLine: number               // 50
  content: string               // 实际代码文本
  embedding: Float32Array       // 768 维向量
  indexedAt: number             // 索引时间戳
}
```

### Conversation Turn

```
{
  turnId: number
  userMessage: string
  assistantSummary: string      // 或完整回复
  embedding: Float32Array       // 768 维向量
  timestamp: number
}
```

## Correctness Properties

- **幂等索引**: 对同一目录多次调用 `indexDirectory` 不会产生重复向量
- **增量更新**: 修改文件后重新索引，旧 chunks 被替换而非追加
- **路径安全**: 所有文件路径限定在 workspacePath 内
- **WAL 持久化**: zvec 内置 WAL 保证崩溃后数据不丢失

## Error Handling

| 场景 | 处理策略 |
|------|---------|
| zvec 未安装 | `RagService.initialize()` 检测并降级，工具标记为不可用 |
| Embedding API 不可用 | 返回明确错误信息，不静默失败 |
| 超大文件 | 超过 maxFileSize 的文件跳过，记录日志 |
| 磁盘空间不足 | zvec WAL 抛错，向上传播异常 |
| 并发索引 | 使用 Mutex 锁防止重复索引同一 collection |

## Test Strategy

- **Unit Tests**: RagService 各方法（使用内存 zvec collection）
- **Integration Tests**: rag_search 工具端到端调用
- **Manual Tests**: 索引真实项目 → 语义搜索 → 验证结果相关性
- **Performance Tests**: 1000 文件项目索引时间 < 5 分钟

## File Structure

```
packages/core/src/rag/
├── index.ts                 # 导出入口
├── rag-service.ts           # RagService 核心
├── embedding-provider.ts    # EmbeddingProvider 接口和实现
├── collection-manager.ts    # zvec Collection 管理
└── chunker.ts               # 文件分块逻辑

packages/core/src/tools/
└── rag-tool.ts              # rag_search 工具定义
```

## References

[^1]: (Website) — [zvec Node.js Binding README](https://www.npmjs.com/package/@zvec/zvec)
[^2]: (Website) — [zvec 官方文档](https://zvec.org/zh/docs/db/)
[^3]: (core/src/agent/agent-loop.ts#L30) — [AgentLoop 现有实现](packages/core/src/agent/agent-loop.ts)
[^4]: (core/src/tools/tool-registry.ts#L24) — [ToolRegistry 现有实现](packages/core/src/tools/tool-registry.ts)
[^5]: (core/src/tools/search-tools.ts#L1) — [搜索工具现有实现](packages/core/src/tools/search-tools.ts)
