/**
 * RagService - 检索增强生成服务
 *
 * 核心服务层，封装:
 * - 目录索引: 扫描项目文件并建立向量索引
 * - 语义搜索: 自然语言查询代码库
 * - 会话记忆: 对话历史向量检索
 */

import * as path from "path";
import { promises as fs } from "fs";
import { CollectionManager, SESSION_FIELDS } from "./collection-manager";
import { chunkFile, isIndexableFile, estimateTokens } from "./chunker";
import { type EmbeddingProvider } from "./embedding-provider";

export interface RagConfig {
  workspacePath: string;
  embeddingProvider: EmbeddingProvider;
  maxFileSize?: number;
  extensions?: string[];
}

export interface IndexOptions {
  forceReindex?: boolean;
  onProgress?: (current: number, total: number, filePath: string) => void;
}

export interface SearchOptions {
  fileTypes?: string[];
  minScore?: number;
}

export interface SearchResult {
  filePath: string;
  startLine: number;
  endLine: number;
  content: string;
  score: number;
}

export interface ConversationTurn {
  turnId: number;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

export interface MemorySearchResult {
  summary: string;
  score: number;
  turnId: number;
  role: string;
  timestamp: number;
}

export interface IndexStats {
  files: number;
  chunks: number;
  durationMs: number;
}

/** 单文件索引大小上限（200KB），超出则跳过 */
const DEFAULT_MAX_FILE_SIZE = 200 * 1024;
/** 语义检索的最低相似度阈值，低于此分不返回 */
const MIN_SCORE = 0.3;
/** 向量化批处理大小，按批 embedding 以降低请求次数 */
const BATCH_SIZE = 20;

export class RagService {
  private cm: CollectionManager;
  private embeddingProvider: EmbeddingProvider;
  private workspacePath: string;
  private maxFileSize: number;
  private indexMeta: Map<string, number> = new Map(); // filePath → mtimeMs

  constructor(config: RagConfig) {
    this.workspacePath = config.workspacePath;
    this.embeddingProvider = config.embeddingProvider;
    this.maxFileSize = config.maxFileSize || DEFAULT_MAX_FILE_SIZE;
    const dbPath = path.join(config.workspacePath, ".aitool", "rag");
    this.cm = new CollectionManager(dbPath);
  }

  /**
   * 初始化底层向量集合：创建 "code" 与 "sessions" 两个集合。
   *
   * @returns 集合就绪后 resolve
   */
  async initialize(): Promise<void> {
    await this.cm.getOrCreate(
      "code",
      this.embeddingProvider.dimension,
    );
    await this.cm.getOrCreate(
      "sessions",
      this.embeddingProvider.dimension,
      undefined,
      SESSION_FIELDS,
    );
  }

  /**
   * 扫描目录、分块、向量化并写入代码集合。
   *
   * 按 mtime 做增量索引（forceReindex 时全量）；超出文件大小上限的跳过。
   * 失败安全：单个文件读取/解析异常时静默跳过，不阻断整体索引。
   *
   * @param dirPath 相对工作区的待索引目录
   * @param options.forceReindex 忽略 mtime 差异强制重建
   * @param options.onProgress 进度回调（current/total/filePath）
   * @returns 索引统计（文件数/块数/耗时）
   */
  async indexDirectory(
    dirPath: string,
    options: IndexOptions = {},
  ): Promise<IndexStats> {
    const startTime = Date.now();
    const absoluteDir = path.resolve(this.workspacePath, dirPath);

    await this.cm.getOrCreate("code", this.embeddingProvider.dimension);

    const files = await this.scanFiles(absoluteDir);
    let totalChunks = 0;

    for (let i = 0; i < files.length; i += BATCH_SIZE) {
      const batch = files.slice(i, i + BATCH_SIZE);
      const batchDocs: Array<{
        id: string;
        vectors: Record<string, number[]>;
        fields: Record<string, string | number>;
      }> = [];

      const batchTexts: string[] = [];
      const batchMetas: Array<{ id: string; filePath: string; startLine: number; endLine: number }> = [];

      for (const filePath of batch) {
        if (options.onProgress) {
          options.onProgress(i + batch.indexOf(filePath) + 1, files.length, filePath);
        }

        try {
          const stat = await fs.stat(filePath);
          if (stat.size > this.maxFileSize) continue;

          if (!options.forceReindex) {
            // 增量索引：mtime 未变则跳过
            const prevMtime = this.indexMeta.get(filePath);
            if (prevMtime === stat.mtimeMs) continue;
          }

          const content = await fs.readFile(filePath, "utf-8");
          const chunks = chunkFile(content);
          const relativePath = path.relative(this.workspacePath, filePath);

          for (let ci = 0; ci < chunks.length; ci++) {
            const chunk = chunks[ci];
            const safePath = relativePath.replace(/\//g, "__");
            const id = `${safePath}@L${chunk.startLine}-L${chunk.endLine}`;
            batchTexts.push(chunk.content);
            batchMetas.push({
              id,
              filePath: relativePath,
              startLine: chunk.startLine,
              endLine: chunk.endLine,
            });
          }

          this.indexMeta.set(filePath, stat.mtimeMs);
        } catch (err) {
          // skip unreadable files silently
        }
      }

      if (batchTexts.length > 0) {
        const embeddings = await this.embeddingProvider.embed(batchTexts);

        for (let j = 0; j < batchMetas.length; j++) {
          const meta = batchMetas[j];
          batchDocs.push({
            id: meta.id,
            vectors: { embedding: embeddings[j] },
            fields: {
              filePath: meta.filePath,
              startLine: meta.startLine,
              endLine: meta.endLine,
            },
          });
        }

        await this.cm.insert("code", batchDocs);
        totalChunks += batchDocs.length;
      }
    }

    return {
      files: files.length,
      chunks: totalChunks,
      durationMs: Date.now() - startTime,
    };
  }

  /**
   * 语义检索：将查询向量化后在代码集合中做 Cosine top-K 召回。
   *
   * 失败安全：embedder 异常时向上抛出；命中结果再按 minScore 与文件类型过滤。
   *
   * @param query 查询文本（通常是自然语言描述）
   * @param topK 返回的最大片段数
   * @param options.minScore 最低相似度阈值，默认 0.3
   * @param options.fileTypes 限定返回的文件类型
   * @returns 相关代码位置（按相似度降序；content 需按需从磁盘读取）
   */
  async search(
    query: string,
    topK: number = 10,
    options: SearchOptions = {},
  ): Promise<SearchResult[]> {
    const minScore = options.minScore ?? MIN_SCORE;

    const [queryVec] = await this.embeddingProvider.embed([query]);

    // 先扩大召回（topK*2）再过滤，提升最终精度
    const results = await this.cm.query("code", queryVec, topK * 2);

    return results
      .filter((r) => r.score >= minScore)
      .filter((r) => {
        if (!options.fileTypes || options.fileTypes.length === 0) return true;
        const ext = path.extname(r.id).toLowerCase();
        return options.fileTypes.some((ft) => ext === `.${ft}` || ext === ft);
      })
      .slice(0, topK)
      .map((r) => ({
        filePath: r.fields.filePath || r.id.split("@")[0].replace(/__/g, "/"),
        startLine: r.fields.startLine || 0,
        endLine: r.fields.endLine || 0,
        content: "", // content needs to be read from disk on demand
        score: r.score,
      }));
  }

  /**
   * 将一轮对话（user/assistant）向量化写入会话集合，供后续记忆检索。
   *
   * @param sessionId 会话 ID（集合按会话隔离）
   * @param turns 待索引的对话轮次
   */
  async indexConversation(sessionId: string, turns: ConversationTurn[]): Promise<void> {
    if (turns.length === 0) return;

    await this.cm.getOrCreate(
      `sessions_${sessionId}`,
      this.embeddingProvider.dimension,
      undefined,
      SESSION_FIELDS,
    );

    const texts: string[] = [];
    const docMetas: Array<{ id: string; turnId: number; role: string; timestamp: number }> = [];

    for (const turn of turns) {
      texts.push(turn.content);
      docMetas.push({
        id: `turn_${turn.turnId}_${turn.role}`,
        turnId: turn.turnId,
        role: turn.role,
        timestamp: turn.timestamp,
      });
    }

    const embeddings = await this.embeddingProvider.embed(texts);
    const batchDocs = docMetas.map((doc, i) => ({
      id: doc.id,
      vectors: { embedding: embeddings[i] },
      fields: {
        sessionId,
        turnId: doc.turnId,
        role: doc.role,
        timestamp: doc.timestamp,
        content: turns[i].content,
      } as Record<string, string | number>,
    }));

    await this.cm.insert(`sessions_${sessionId}`, batchDocs);
  }

  /**
   * 语义检索历史对话：将查询向量化后在会话集合中做 Cosine top-K 召回。
   *
   * 失败安全：集合不存在或创建异常时返回空列表，不阻断主流程。
   *
   * @param sessionId 会话 ID
   * @param query 查询文本（通常是当前用户消息）
   * @param topK 返回的最大轮次数，默认 5
   * @returns 相关历史轮次摘要（按相似度降序）
   */
  async searchConversation(
    sessionId: string,
    query: string,
    topK: number = 5,
  ): Promise<MemorySearchResult[]> {
    const collectionName = `sessions_${sessionId}`;
    // 会话集合尚未建立时直接返回空，避免无谓创建
    if (!this.cm.listNames().includes(collectionName)) return [];

    try {
      await this.cm.getOrCreate(
        collectionName,
        this.embeddingProvider.dimension,
        undefined,
        SESSION_FIELDS,
      );
    } catch {
      return [];
    }

    const [queryVec] = await this.embeddingProvider.embed([query]);
    const results = await this.cm.query(collectionName, queryVec, topK * 2);

    return results
      .sort((a, b) => (b.score || 0) - (a.score || 0))
      .slice(0, topK)
      .map((r) => ({
        summary: (r.fields.content as string) || r.id || "",
        score: r.score || 0,
        turnId: (r.fields.turnId as number) || 0,
        role: (r.fields.role as string) || "unknown",
        timestamp: (r.fields.timestamp as number) || 0,
      }));
  }

  /** 清空代码集合索引并重建空集合（保留目录结构） */
  async clearIndex(): Promise<void> {
    await this.cm.drop("code");
    this.indexMeta.clear();
    await this.cm.getOrCreate("code", this.embeddingProvider.dimension);
  }

  /** 返回各集合名称与文档数（zvec 不直接暴露 docCount，固定为 0） */
  getStats(): { name: string; docCount: number }[] {
    return this.cm.listNames().map((name) => ({
      name,
      docCount: 0, // zvec doesn't expose doc count easily
    }));
  }

  /**
   * 递归扫描目录，返回可索引文件的绝对路径列表。
   *
   * @param dir 扫描根目录
   * @returns 命中可索引扩展名、且未被 .gitignore 忽略的文件路径
   */
  private async scanFiles(dir: string): Promise<string[]> {
    const results: string[] = [];
    const gitignorePatterns = await this.loadGitignore(dir);

    async function walk(currentDir: string) {
      const entries = await fs.readdir(currentDir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(currentDir, entry.name);
        const relative = path.relative(dir, fullPath);

        if (relative.startsWith(".") || relative.includes("node_modules")) continue;
        if (gitignorePatterns.some((p) => p.test(relative))) continue;

        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile() && isIndexableFile(entry.name)) {
          results.push(fullPath);
        }
      }
    }

    await walk(dir);
    return results;
  }

  /**
   * 加载并编译目录根部的 .gitignore 为 RegExp 数组。
   *
   * @param dir 目标目录
   * @returns 忽略规则的正则列表（无文件时为空）
   */
  private async loadGitignore(dir: string): Promise<RegExp[]> {
    try {
      const content = await fs.readFile(path.join(dir, ".gitignore"), "utf-8");
      return content
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
        .map((p) => new RegExp("^" + p.replace(/\*/g, ".*").replace(/\?/g, ".") + ""));
    } catch {
      return [];
    }
  }
}
