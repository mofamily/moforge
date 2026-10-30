/**
 * zvec RAG 模块 - 向量搜索与语义检索
 *
 * 基于 @zvec/zvec 嵌入式向量数据库，提供:
 * - 代码索引: 将项目文件 embedding 后存储
 * - 语义搜索: 自然语言搜索代码库
 * - 会话记忆: 对话历史向量检索
 */

export { RagService } from "./rag-service";
export type {
  RagConfig,
  IndexOptions,
  SearchOptions,
  SearchResult,
  IndexStats,
  ConversationTurn,
  MemorySearchResult,
} from "./rag-types";
export { createRagTool, createRagIndexTool } from "../tools/rag-tool";
export { type EmbeddingProvider, OpenAIEmbeddingProvider, OllamaEmbeddingProvider } from "./embedding-provider";
