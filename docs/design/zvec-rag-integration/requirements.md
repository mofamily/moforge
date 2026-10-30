# zvec 向量搜索集成 — 需求文档

## 引言

为 AI Coding Tool (jzWorkBuddy) 的 TypeScript 实现集成 `@zvec/zvec` 嵌入式向量数据库，提供语义代码检索和会话记忆能力，弥补现有 `grep`/`glob` 只能关键词匹配的不足。

## 术语表

- **zvec**：阿里巴巴开源嵌入式向量数据库，进程内运行，支持 HNSW 索引、WAL 持久化
- **Embedding（嵌入）**：将文本转换为固定维度浮点向量的过程，语义相近的文本向量距离近
- **RAG（检索增强生成，Retrieval-Augmented Generation）**：先检索相关文档片段，再将片段注入 LLM 上下文增强回答质量
- **Collection（集合）**：zvec 中的向量集合，类似关系数据库中的表
- **HNSW**：分层可导航小世界图算法，用于近似最近邻搜索
- **RagService**：本项目中封装 zvec 操作的服务层
- **Chunk（分块）**：将大文件分割成的可控大小的文本片段

## 需求

### R1 — 代码索引

**用户故事**：作为 AI Agent，我希望按目录将项目文件索引为向量，以便后续通过语义搜索找到相关代码。

#### 验收标准

1. `RagService` SHALL 提供 `indexDirectory(dirPath: string, options: IndexOptions)` 方法。
2. 当调用 `indexDirectory` 时，`RagService` SHALL 递归扫描目录下的文本文件。
3. 扫描时，`RagService` SHALL 跳过匹配 `.gitignore` 模式的文件以及超过 200KB 的文件。
4. `RagService` SHALL 在生成 embedding 前将每个文件切分为 500–2000 token 的 chunk。
5. 当某文件曾被索引过时，`RagService` SHALL 仅基于文件修改时间更新已变更的文件中。
6. `RagService` SHALL 在每个 chunk 向量的同时存储文件路径与行范围元数据。

---

### R2 — 语义代码搜索

**用户故事**：作为 AI Agent，我希望用自然语言搜索代码库，以便找到语义相关但关键词不匹配的代码。

#### 验收标准

1. `RagService` SHALL 提供 `search(query: string, topK: number, options?: SearchOptions)` 方法。
2. 当调用 `search` 时，`RagService` SHALL 将查询文本转换为 embedding 向量。
3. `RagService` SHALL 返回按余弦相似度降序排列的结果，每条包含文件路径、行范围、chunk 内容与得分。
4. 若查询未命中相似度阈值 0.3 以上的结果，`RagService` SHALL 返回空数组。
5. `RagService` SHALL 支持通过 `SearchOptions.fileTypes` 按文件扩展名过滤结果。

---

### R3 — RAG 搜索工具

**用户故事**：作为 AI Agent，我希望 `rag_search` 作为一个可调用的工具，以便在 Agent Loop 中像使用 grep 一样使用语义搜索。

#### 验收标准

1. 系统 SHALL 提供一个注册在 ToolRegistry 中的 `rag_search` 工具。
2. `rag_search` 工具 SHALL 接受参数 `query`（字符串）、`topK`（数字，默认 10）和 `fileTypes`（字符串数组，可选）。
3. 当调用 `rag_search` 时，工具 SHALL 以提供的参数调用 `RagService.search()`。
4. 工具 SHALL 返回格式化文本结果，每条包含相对文件路径、行范围和相关性得分。
5. `rag_search` 工具的风险级别 SHALL 为 `safe`。

---

### R4 — 会话记忆

**用户故事**：作为 AI Agent，我希望在长会话中检索历史相关上下文，以便当对话超过 token 限制被裁剪后仍能保持关键信息的连续性。

#### 验收标准

1. `RagService` SHALL 提供 `indexConversation(sessionId: string, turns: ConversationTurn[])` 方法。
2. 当一轮对话完成后，系统 SHALL 将用户-助手消息对做 embedding 并存入该会话专属的 collection。
3. `RagService` SHALL 提供 `searchConversation(sessionId: string, query: string, topK: number)` 方法。
4. 当 `AgentLoop` 为 LLM 准备消息时，系统 SHALL 检索 top 5 相关历史轮次并将其注入上下文。

---

### R5 — 数据持久化

**用户故事**：作为开发者，我希望向量索引持久化到磁盘，以便重启后无需重新索引。

#### 验收标准

1. `RagService` SHALL 将每个 zvec Collection 存储在 `<workspace>/.aitool/rag/<collection-name>/`。
2. 当 `RagService` 初始化时，系统 SHALL 从磁盘重新打开已有 collection。
3. 系统 SHALL 使用 zvec WAL（写前日志）实现崩溃安全持久化。
4. `RagService` SHALL 提供 `clearIndex(collectionName: string)` 以从磁盘删除某个 collection。

---

### R6 — Embedding 模型集成

**用户故事**：作为开发者，我希望使用已有的 LLM API 生成 embedding，以便无需额外部署 embedding 服务。

#### 验收标准

1. `RagService` SHALL 接受 `EmbeddingProvider` 接口，其包含 `embed(texts: string[]): Promise<number[][]>` 方法。
2. 系统 SHALL 提供一个默认的 `OpenAIEmbeddingProvider`，复用所配置 LLM 的 baseURL 与 apiKey。
3. 当 LLM Provider 不支持 embeddings 时，`RagService` SHALL 回退到本地 embedding provider。
