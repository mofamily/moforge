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
import { CollectionManager, SESSION_FIELDS, USER_PROFILE_FIELDS, TASK_STEP_FIELDS } from "./collection-manager";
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

/** 跨会话用户画像条目（§4.7.2 ②，越用越理解用户） */
export interface UserProfileEntry {
  /** 画像来源：G1 规划推理 / 中断反馈(拒绝·选择·补充) / 显式偏好 */
  kind: 'planner_thinking' | 'interrupt_feedback' | 'preference';
  /** 待嵌入的画像文本（如规划推理全文、用户拒绝某危险操作的说明） */
  text: string;
  /** 来源会话 ID（可空，画像跨会话共享） */
  sessionId?: string;
  /** 产生时间戳（毫秒） */
  timestamp?: number;
}

/** 跨会话用户画像检索结果 */
export interface UserProfileResult {
  summary: string;
  score: number;
  kind: string;
}

/** 任务步骤索引条目（§4.7.2 ①，双写 + 过往任务召回） */
export interface TaskStepIndexEntry {
  planId: string;
  stepId: string;
  sessionId?: string;
  title: string;
  description: string;
  expectedOutcome?: string;
  status?: string;
}

/** 任务步骤检索结果 */
export interface TaskStepSearchResult {
  summary: string;
  score: number;
  planId: string;
  stepId: string;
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
    // 跨会话用户画像集合（§4.7.2 ②，越用越理解用户）：G1 规划推理 + 中断反馈沉淀于此
    await this.cm.getOrCreate(
      "user_profile",
      this.embeddingProvider.dimension,
      undefined,
      USER_PROFILE_FIELDS,
    );
    // 任务步骤集合（§4.7.2 ①，双写）：步骤完成/落库时派生嵌入，供后续会话召回「用户做过什么」
    await this.cm.getOrCreate(
      "task_steps",
      this.embeddingProvider.dimension,
      undefined,
      TASK_STEP_FIELDS,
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

  /**
   * 写入跨会话用户画像（§4.7.2 ②，越用越理解用户）。
   *
   * 画像来源：G1 规划推理（用户目标/约束/思维方式）、中断反馈（用户拒绝/选择/补充）、显式偏好。
   * 这些文本跨会话沉淀到 `user_profile` 集合，使后续会话的 executePlan/run 能检索并贴合用户习惯。
   *
   * @param entries 待写入的画像条目
   */
  async indexUserProfile(entries: UserProfileEntry[]): Promise<void> {
    if (entries.length === 0) return;

    await this.cm.getOrCreate(
      "user_profile",
      this.embeddingProvider.dimension,
      undefined,
      USER_PROFILE_FIELDS,
    );

    const texts = entries.map((e) => e.text);
    const embeddings = await this.embeddingProvider.embed(texts);
    const batchDocs = entries.map((e, i) => ({
      id: `up_${e.kind}_${e.timestamp || Date.now()}_${i}`,
      vectors: { embedding: embeddings[i] },
      fields: {
        kind: e.kind,
        sessionId: e.sessionId || "",
        timestamp: e.timestamp || Date.now(),
        content: e.text,
      } as Record<string, string | number>,
    }));

    await this.cm.insert("user_profile", batchDocs);
  }

  /**
   * 列出全部用户画像条目（问题6/§4.6 持久记忆面板用，不做相似度过滤）。
   * 集合未建立时返回空数组。
   */
  async listUserProfile(): Promise<UserProfileEntry[]> {
    if (!this.cm.listNames().includes("user_profile")) return [];
    try {
      const docs = await this.cm.listAll("user_profile");
      return docs.map((d) => ({
        kind: (d.fields.kind as UserProfileEntry['kind']) || 'preference',
        text: (d.fields.content as string) || '',
        sessionId: (d.fields.sessionId as string) || undefined,
        timestamp: (d.fields.timestamp as number) || undefined,
      }));
    } catch {
      return [];
    }
  }

  /**
   * 导出全部用户画像为 JSON 字符串（问题6/§4.6 跨设备迁移用）。
   */
  async exportUserProfile(): Promise<string> {
    const entries = await this.listUserProfile();
    return JSON.stringify(entries, null, 2);
  }

  /**
   * 导入用户画像（问题6/§4.6 跨设备迁移用）。
   * @param jsonStr 导出的 JSON 字符串
   */
  async importUserProfile(jsonStr: string): Promise<void> {
    const parsed: unknown = JSON.parse(jsonStr);
    if (!Array.isArray(parsed)) {
      throw new Error('用户画像导入格式错误：根节点必须是数组');
    }
    // RES-6：逐条 schema 校验，过滤畸形条目（缺 text / kind 非法会导致 embed(undefined)），
    // 全部无效时明确报错而非静默 no-op 仍返回 success。
    const valid: UserProfileEntry[] = [];
    for (const e of parsed) {
      if (
        e &&
        typeof (e as any).text === 'string' &&
        (e as any).text.trim().length > 0 &&
        ['planner_thinking', 'interrupt_feedback', 'preference'].includes((e as any).kind)
      ) {
        valid.push({
          kind: (e as any).kind,
          text: (e as any).text,
          sessionId: typeof (e as any).sessionId === 'string' ? (e as any).sessionId : undefined,
          timestamp: typeof (e as any).timestamp === 'number' ? (e as any).timestamp : undefined,
        });
      }
    }
    if (valid.length === 0) {
      throw new Error('用户画像导入失败：未找到任何有效条目（每条需含非空 text 与合法 kind）');
    }
    await this.indexUserProfile(valid);
  }

  /**
   * 清空全部用户画像（问题6/§4.6 记忆重置用）。
   */
  async clearUserProfile(): Promise<void> {
    if (this.cm.listNames().includes("user_profile")) {
      await this.cm.drop("user_profile");
    }
  }

  /**
   * 语义检索跨会话用户画像（§4.7.2 ②）。
   *
   * 失败安全：集合尚未建立或创建异常时返回空列表，不阻断主流程。
   *
   * @param query 查询文本（通常是当前用户消息/任务目标）
   * @param topK 返回的最大条数，默认 3
   * @returns 相关画像条目（按相似度降序）
   */
  async searchUserProfile(
    query: string,
    topK: number = 3,
  ): Promise<UserProfileResult[]> {
    const collectionName = "user_profile";
    if (!this.cm.listNames().includes(collectionName)) return [];

    try {
      await this.cm.getOrCreate(
        collectionName,
        this.embeddingProvider.dimension,
        undefined,
        USER_PROFILE_FIELDS,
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
        kind: (r.fields.kind as string) || "unknown",
      }));
  }

  /**
   * 双写任务步骤到向量集合（§4.7.2 ①，越用越理解用户）。
   *
   * 在结构化落库（task_steps 表）的同时把步骤标题+描述+预期派生嵌入 `task_steps` 集合，
   * 供后续会话 executePlan 召回「用户做过什么」，对齐用户的工作模式。
   *
   * @param entries 待索引的步骤条目
   */
  async indexTaskStep(entries: TaskStepIndexEntry[]): Promise<void> {
    if (entries.length === 0) return;

    await this.cm.getOrCreate(
      "task_steps",
      this.embeddingProvider.dimension,
      undefined,
      TASK_STEP_FIELDS,
    );

    const texts = entries.map((e) =>
      `${e.title}\n${e.description}${e.expectedOutcome ? `\n预期: ${e.expectedOutcome}` : ""}`,
    );
    const embeddings = await this.embeddingProvider.embed(texts);
    const batchDocs = entries.map((e, i) => ({
      id: `ts_${e.planId}_${e.stepId}`,
      vectors: { embedding: embeddings[i] },
      fields: {
        planId: e.planId,
        stepId: e.stepId,
        sessionId: e.sessionId || "",
        status: e.status || "",
        content: texts[i],
      } as Record<string, string | number>,
    }));

    await this.cm.insert("task_steps", batchDocs);
  }

  /**
   * 语义检索过往任务步骤（§4.7.2 ①）。
   *
   * 失败安全：集合尚未建立或创建异常时返回空列表。
   *
   * @param query 查询文本（通常是当前用户消息/任务目标）
   * @param topK 返回的最大条数，默认 3
   * @returns 相关历史步骤（按相似度降序）
   */
  async searchTaskSteps(
    query: string,
    topK: number = 3,
  ): Promise<TaskStepSearchResult[]> {
    const collectionName = "task_steps";
    if (!this.cm.listNames().includes(collectionName)) return [];

    try {
      await this.cm.getOrCreate(
        collectionName,
        this.embeddingProvider.dimension,
        undefined,
        TASK_STEP_FIELDS,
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
        planId: (r.fields.planId as string) || "",
        stepId: (r.fields.stepId as string) || "",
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
