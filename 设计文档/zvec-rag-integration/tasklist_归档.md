# zvec 向量搜索集成 — 实施任务列表

> **✅ 已归档（2026-07-13）**：本文档描述 **TS 端** RAG 实施任务。经核查，`packages/core/src/rag/` 下 `rag-service.ts / embedding-provider.ts / collection-manager.ts / chunker.ts` 及 `tools/rag-tool.ts` 均已落地，`AgentLoop` 已集成 `ragService`，会话记忆检索（`indexConversation/searchConversation`）已实现。所有任务实际已完成，故整体归档。Java 端 RAG 实现见 `OpenAICompatibleEmbeddingProvider` + 自研 `VectorStore`（非 zvec），不在此清单范围。

## Phase 1: 基础设施搭建

- [x] **T1.1** 安装 `@zvec/zvec` 依赖并验证原生绑定可用
  - `npm install @zvec/zvec -w @ai-tool/core`
  - 编写 smoke test: 创建/写入/查询一个简单 collection

- [x] **T1.2** 创建 `packages/core/src/rag/` 目录结构
  - `index.ts`, `rag-service.ts`, `embedding-provider.ts`, `collection-manager.ts`, `chunker.ts`

- [x] **T1.3** 实现 `EmbeddingProvider` 接口和 `OpenAIEmbeddingProvider`
  - 复用现有 LLM baseURL/apiKey 配置
  - 调用 `/v1/embeddings` 端点
  - 支持 `text-embedding-3-small` (1536d) 等模型

- [x] **T1.4** 实现 `CollectionManager` (zvec 封装层)
  - 封装 `ZVecCreateAndOpen` / `insertSync` / `querySync`
  - 使用 `worker_threads` 异步化同步 zvec API
  - 自动管理 `.aitool/rag/` 目录下的 collection 文件

## Phase 2: 核心功能

- [x] **T2.1** 实现 `chunker.ts` 文件分块逻辑
  - 按行分割，保持函数/类完整性
  - 可配置 chunkSize (默认 1000 tokens) 和 overlap (100 tokens)
  - 支持 `.ts`, `.js`, `.py`, `.java`, `.go`, `.rs`, `.md` 等文件

- [x] **T2.2** 实现 `RagService.indexDirectory()`
  - 递归扫描目录，跳过 `.gitignore` 匹配和超限文件
  - 按 mtime 增量更新
  - 返回 `IndexStats`（文件数、chunks 数、耗时）

- [x] **T2.3** 实现 `RagService.search()`
  - 将查询文本 embed 后执行 zvec 向量检索
  - 支持 fileTypes 过滤
  - 返回 sorted SearchResult[]
  - 相似度阈值 0.3 以下的结果过滤

- [x] **T2.4** 实现 `rag_search` 工具 (`rag-tool.ts`)
  - ToolDefinition: name=`rag_search`, riskLevel=`safe`
  - 参数: query, topK(10), fileTypes(optional)
  - Handler: 调用 `RagService.search()` 并格式化输出

## Phase 3: 集成与优化

- [x] **T3.1** 在 AgentLoop 中集成 RagService
  - `AgentLoopConfig` 新增可选 `ragService` 字段
  - ToolRegistry 注册 `rag_search`（当 ragService 存在时）
  - `indexDirectory` 作为启动时可选项暴露给 CLI/Web

- [x] **T3.2** 实现会话记忆检索 (R4)
  - `RagService.indexConversation()` 和 `searchConversation()`
  - AgentLoop 每轮对话前注入 top 5 相关历史轮次
  - 使用 sessionId 隔离 collection

- [x] **T3.3** 实现 `RagService.clearIndex()` 和数据统计
  - 删除指定 collection 的磁盘文件
  - `getStats()` 返回各 collection 的文档数和磁盘占用

- [x] **T3.4** 更新 CLI 和 Web 启动流程
  - CLI: `--rag` 参数启用 RAG，启动时自动索引项目
  - Web: 后端初始化时加载 RagService
  - 更新 `index.ts` 导出新增模块

## Phase 4: 测试与文档

- [x] **T4.1** 编写单元测试
  - `rag-service.test.ts`: 索引/搜索/清理
  - `chunker.test.ts`: 分块边界测试
  - `collection-manager.test.ts`: zvec CRUD
  - `rag-tool.test.ts`: 工具注册和执行

- [x] **T4.2** 编写集成测试
  - 用一个 50 文件的 mock 项目验证端到端: 索引 → 搜索 → Agent 调用

- [x] **T4.3** 更新项目文档
  - 更新 README.md 添加 RAG 功能说明
  - 更新 `@ai-tool/core` 的 `index.ts` JSDoc
