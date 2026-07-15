# Requirements Document — zvec 向量搜索集成

## Introduction

为 AI Coding Tool (jzWorkBuddy) 的 TypeScript 实现集成 `@zvec/zvec` 嵌入式向量数据库，提供语义代码检索和会话记忆能力，弥补现有 `grep`/`glob` 只能关键词匹配的不足。

## Glossary

- **zvec**: 阿里巴巴开源嵌入式向量数据库，进程内运行，支持 HNSW 索引、WAL 持久化
- **Embedding**: 将文本转换为固定维度浮点向量的过程，语义相近的文本向量距离近
- **RAG (Retrieval-Augmented Generation)**: 先检索相关文档片段，再将片段注入 LLM 上下文增强回答质量
- **Collection**: zvec 中的向量集合，类似关系数据库中的表
- **HNSW**: 分层可导航小世界图算法，用于近似最近邻搜索
- **RagService**: 本项目中封装 zvec 操作的服务层
- **Chunk**: 将大文件分割成的可控大小的文本片段

## Requirements

### R1 — 代码索引

**User Story:** AS AI Agent，I want 按目录索引项目文件为向量，so that 后续可以通过语义搜索找到相关代码。

#### Acceptance Criteria

1. THE `RagService` SHALL provide `indexDirectory(dirPath: string, options: IndexOptions)` method.
2. WHEN `indexDirectory` is called, THE `RagService` SHALL recursively scan the directory for text files.
3. WHILE scanning, THE `RagService` SHALL skip files matching `.gitignore` patterns and files exceeding 200KB.
4. THE `RagService` SHALL split each file into chunks of 500-2000 tokens before generating embeddings.
5. WHEN a file has been previously indexed, THE `RagService` SHALL update only modified files based on file modification time.
6. THE `RagService` SHALL store file path and line range metadata alongside each chunk vector.

---

### R2 — 语义代码搜索

**User Story:** AS AI Agent，I want 用自然语言搜索代码库，so that 我能找到语义相关但关键词不匹配的代码。

#### Acceptance Criteria

1. THE `RagService` SHALL provide `search(query: string, topK: number, options?: SearchOptions)` method.
2. WHEN `search` is called, THE `RagService` SHALL convert the query text to an embedding vector.
3. THE `RagService` SHALL return results sorted by cosine similarity descending, each containing file path, line range, chunk content, and score.
4. IF the query matches no results above a similarity threshold of 0.3, THE `RagService` SHALL return an empty array.
5. THE `RagService` SHALL support filtering results by file extension via `SearchOptions.fileTypes`.

---

### R3 — RAG 搜索工具

**User Story:** AS AI Agent，I want `rag_search` 作为一个可调用的工具，so that 我可以在 Agent Loop 中像使用 grep 一样使用语义搜索。

#### Acceptance Criteria

1. THE system SHALL provide a `rag_search` tool registered in ToolRegistry.
2. THE `rag_search` tool SHALL accept parameters `query` (string), `topK` (number, default 10), and `fileTypes` (string array, optional).
3. WHEN `rag_search` is invoked, THE tool SHALL call `RagService.search()` with the provided parameters.
4. THE tool SHALL return formatted text results including relative file path, line range, and relevance score for each match.
5. THE `rag_search` tool SHALL have risk level `safe`.

---

### R4 — 会话记忆

**User Story:** AS AI Agent，I want 在长会话中检索历史相关上下文，so that 当对话超过 token 限制裁剪后仍能保持关键信息的连续性。

#### Acceptance Criteria

1. THE `RagService` SHALL provide `indexConversation(sessionId: string, turns: ConversationTurn[])` method.
2. WHEN a conversation turn completes, THE system SHALL embed the user-assistant message pair and store it in a session-specific collection.
3. THE `RagService` SHALL provide `searchConversation(sessionId: string, query: string, topK: number)` method.
4. WHEN `AgentLoop` prepares messages for LLM, THE system SHALL retrieve top 5 relevant historical turns and inject them as context.

---

### R5 — 数据持久化

**User Story:** AS 开发者，I want 向量索引持久化到磁盘，so that 重启后无需重新索引。

#### Acceptance Criteria

1. THE `RagService` SHALL store each zvec Collection at `<workspace>/.aitool/rag/<collection-name>/`.
2. WHEN `RagService` is initialized, THE system SHALL reopen existing collections from disk.
3. THE system SHALL use zvec WAL (Write-Ahead Log) for crash-safe persistence.
4. THE `RagService` SHALL provide `clearIndex(collectionName: string)` to delete a collection from disk.

---

### R6 — Embedding 模型集成

**User Story:** AS 开发者，I want 使用已有的 LLM API 生成 embedding，so that 无需额外部署 embedding 服务。

#### Acceptance Criteria

1. THE `RagService` SHALL accept an `EmbeddingProvider` interface with a `embed(texts: string[]): Promise<number[][]>` method.
2. THE system SHALL provide a default `OpenAIEmbeddingProvider` using the same baseURL and apiKey as the configured LLM.
3. WHEN the LLM provider does not support embeddings, THE `RagService` SHALL fall back to a local embedding provider.
