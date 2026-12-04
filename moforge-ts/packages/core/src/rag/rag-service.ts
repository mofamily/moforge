/**
 * RagService - 检索增强生成服务
 *
 * 核心服务层，封装:
 * - 目录索引: 扫描项目文件并建立向量索引
 * - 语义搜索: 自然语言查询代码库
 * - 会话记忆: 对话历史向量检索
 */

import * as path from "path";
import { promises as fs, existsSync, readFileSync, writeFileSync } from "fs";
import {
  CollectionManager,
  SESSION_FIELDS,
  USER_PROFILE_FIELDS,
  TASK_STEP_FIELDS,
} from "./collection-manager";
import { chunkFile, isIndexableFile } from "./chunker";
import { type EmbeddingProvider } from "./embedding-provider";
import type {
  RagConfig,
  IndexOptions,
  SearchOptions,
  SearchResult,
  ConversationTurn,
  MemorySearchResult,
  UserProfileEntry,
  UserProfileResult,
  TaskStepIndexEntry,
  TaskStepSearchResult,
  IndexStats,
} from "./rag-types";

/** 单文件索引大小上限（200KB），超出则跳过 */
const DEFAULT_MAX_FILE_SIZE = 200 * 1024;
/** 语义检索的最低相似度阈值，低于此分不返回 */
const MIN_SCORE = 0.3;
/** 向量化批处理大小，按批 embedding 以降低请求次数 */
const BATCH_SIZE = 20;

/**
 * #158：机器产物目录名（构建/打包/依赖生成物）——一律不参与索引。
 * 典型场景：Electron 打包输出 release-2026xxxx-xx:xx:xx/win-unpacked/resources、
 * dist/build/out/target 等：海量、机器生成、每次构建都变，索引无检索价值且持续占用。
 */
const MACHINE_OUTPUT_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "obj",
  "bin",
  "vendor",
  "coverage",
  "win-unpacked",
  "electron-dist",
  "__pycache__",
  ".next",
  ".nuxt",
  ".output",
  ".cache",
  ".gradle",
  ".venv",
  "venv",
]);

/** #158：机器产物目录名前缀（release-2026xxx / tmp / temp 等时间戳/临时产物目录） */
const MACHINE_OUTPUT_DIR_PREFIXES = ["release", "tmp", "temp", "dist-", "build-"];

/** #158：机器产物文件后缀（压缩/映射/二进制产物，无检索价值） */
const MACHINE_OUTPUT_FILE_SUFFIXES = [".min.js", ".min.css", ".map", ".asar", ".exe", ".dll", ".pdb", ".zip", ".7z", ".tar", ".gz"];

/** #158：判断目录名是否为机器产物目录 */
function isMachineOutputDir(name: string): boolean {
  if (MACHINE_OUTPUT_DIRS.has(name)) return true;
  const lower = name.toLowerCase();
  return MACHINE_OUTPUT_DIR_PREFIXES.some((p) => lower.startsWith(p));
}

/** #158：判断文件名是否为机器产物文件 */
function isMachineOutputFile(name: string): boolean {
  const lower = name.toLowerCase();
  return MACHINE_OUTPUT_FILE_SUFFIXES.some((s) => lower.endsWith(s));
}

export class RagService {
  private cm: CollectionManager;
  private embeddingProvider: EmbeddingProvider;
  private workspacePath: string;
  private maxFileSize: number;
  /**
   * 增量索引元数据：filePath → 上次索引时的 mtimeMs。
   * indexDirectory 比对文件当前 mtime 与此值，相等则跳过（文件未变更），避免重复 embedding 浪费。
   */
  private indexMeta: Map<string, number> = new Map(); // filePath → mtimeMs
  /** #12 修复：增量索引 mtime 元数据落盘路径（<ws>/.moforge/rag/index-meta.json，旧 .aitool/rag 回退），重启后可读回，避免全量重嵌 */
  private indexMetaFile: string = "";

/**
 * 构造 RAG 服务（代码/会话语义检索）。
 * @param config 含 workspacePath / embeddingProvider / maxFileSize；构造时即加载历史索引 mtime 元数据（增量索引跨重启生效）
 */
  constructor(config: RagConfig) {
    this.workspacePath = config.workspacePath;
    this.embeddingProvider = config.embeddingProvider;
    this.maxFileSize = config.maxFileSize || DEFAULT_MAX_FILE_SIZE;
    // #225 品牌收口：索引目录 .aitool/rag → .moforge/rag。新目录存在即用；旧目录存在则回退读旧索引（免重嵌入）；全新安装建新目录。
    const nextDb = path.join(config.workspacePath, ".moforge", "rag");
    const legacyDb = path.join(config.workspacePath, ".aitool", "rag");
    const dbPath = existsSync(nextDb) || !existsSync(legacyDb) ? nextDb : legacyDb;
    this.cm = new CollectionManager(dbPath);
    // #12 修复：构造时即从磁盘加载历史 mtime 元数据，使增量索引跨重启生效
    this.indexMetaFile = path.join(dbPath, "index-meta.json");
    this.loadIndexMetaSync();
  }

  /**
   * 初始化底层向量集合：创建 "code" 与 "sessions" 两个集合。
   *
   * @returns 集合就绪后 resolve
   */
  /**
   * #10 修复：建集合前先解析真实向量维度。
   * Ollama 不在响应中返回维度，provider 仅在首次 embed 时回填 `_dimension`；
   * 若此时仍用「默认768」建集合，而真实模型维度不符（如 bge-m3=1024），
   * 后续 insert/query 会因维度不匹配报错。故先发一次探测 embed 拿到真实维度再建集合。
   */
  private async resolveDimension(): Promise<number> {
    const provider = this.embeddingProvider;
    // 维度已确定（OpenAI 配置值 / Ollama 已配置值）直接复用
    if (provider.dimension && provider.dimension > 0) return provider.dimension;
    // Ollama 未显式配置维度：探测真实向量长度
    try {
      const [vec] = await provider.embed(["__dim_probe__"]);
      if (vec && Array.isArray(vec) && vec.length) return vec.length;
    } catch {
      // 探测失败保持原值，避免 initialize 整体中断主流程
    }
    return provider.dimension || 768;
  }

  async initialize(): Promise<void> {
    const dim = await this.resolveDimension();
    await this.cm.getOrCreate("code", dim);
    await this.cm.getOrCreate(
      "sessions",
      dim,
      undefined,
      SESSION_FIELDS,
    );
    // 跨会话用户画像集合（§4.7.2 ②，越用越理解用户）：G1 规划推理 + 中断反馈沉淀于此
    await this.cm.getOrCreate(
      "user_profile",
      dim,
      undefined,
      USER_PROFILE_FIELDS,
    );
    // 任务步骤集合（§4.7.2 ①，双写）：步骤完成/落库时派生嵌入，供后续会话召回「用户做过什么」
    await this.cm.getOrCreate(
      "task_steps",
      dim,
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
  async indexDirectory(dirPath: string, options: IndexOptions = {}): Promise<IndexStats> {
    const startTime = Date.now();
    const absoluteDir = path.resolve(this.workspacePath, dirPath);

    await this.cm.getOrCreate("code", this.embeddingProvider.dimension);

    const files = await this.scanFiles(absoluteDir);
    let totalChunks = 0;

    // 分批处理：每 BATCH_SIZE 个文件合并为一次 embedding 请求，减少网络往返与并发压力
    for (let i = 0; i < files.length; i += BATCH_SIZE) {
      const batch = files.slice(i, i + BATCH_SIZE);
      const batchDocs: Array<{
        id: string;
        vectors: Record<string, number[]>;
        fields: Record<string, string | number>;
      }> = [];

      const batchTexts: string[] = [];
      const batchMetas: Array<{
        id: string;
        filePath: string;
        startLine: number;
        endLine: number;
      }> = [];
      // #12 修复：收集本批待重索引文件的 chunk id 前缀，插入前按前缀删旧块避免重复插入
      const batchPrefixes = new Set<string>();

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
          // 切块：chunkFile 按行/语法边界把文件拆成若干语义片段，便于后续精确召回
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
            // #12 修复：记录该文件的 chunk id 前缀，供插入前清理旧块
            batchPrefixes.add(safePath + "@");
          }

          this.indexMeta.set(filePath, stat.mtimeMs);
        } catch (err) {
          // skip unreadable files silently
        }
      }

      if (batchTexts.length > 0) {
        // 批量向量化：一次请求得到本批所有片段的 embedding 向量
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

        // #12 修复：插入前先按文件前缀删除旧块，避免文件变更后旧 chunk 残留造成重复插入
        if (batchPrefixes.size > 0) {
          for (const p of batchPrefixes) {
            await this.cm.deleteByPrefix("code", p);
          }
        }
        await this.cm.insert("code", batchDocs);
        totalChunks += batchDocs.length;
      }
    }

    // #12 修复：索引完成后落盘 mtime 元数据，使增量索引跨重启生效（避免下次全量重嵌）
    this.saveIndexMetaSync();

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
   * @returns 相关代码位置（按相似度降序；content 已按 startLine/endLine 从磁盘回填原文片段）
   */
  async search(
    query: string,
    topK: number = 10,
    options: SearchOptions = {},
  ): Promise<SearchResult[]> {
    const minScore = options.minScore ?? MIN_SCORE;

    // 把自然语言查询转成同一向量空间下的 queryVec，才能与代码/记忆片段做余弦相似度比较
    const [queryVec] = await this.embeddingProvider.embed([query]);

    // 先扩大召回（topK*2）再过滤，提升最终精度
    const results = await this.cm.query("code", queryVec, topK * 2);

    const hits = results
      .filter((r) => r.score >= minScore)
      .filter((r) => {
        if (!options.fileTypes || options.fileTypes.length === 0) return true;
        // #6 修复：r.id 形如 src__foo__bar.ts@L1-L100，path.extname 取到 .ts@L1-L100 永不匹配；改用真实 filePath 取扩展名
        const fp = (r.fields.filePath as string) || r.id.split("@")[0].replace(/__/g, "/");
        const ext = path.extname(fp).toLowerCase();
        return options.fileTypes.some((ft) => ext === `.${ft}` || ext === ft);
      })
      .slice(0, topK);

    // G2 修复：按 chunker 记录的 startLine/endLine 从磁盘回读原文片段填入 content，
    // 使 rag_search 直接返回可读片段，无需 agent 再 read_file（#77 Phase 2）
    const filled = await Promise.all(
      hits.map(async (r) => {
        const filePath = r.fields.filePath || r.id.split("@")[0].replace(/__/g, "/");
        const startLine = r.fields.startLine || 0;
        const endLine = r.fields.endLine || 0;
        // #5 修复：stored filePath 是相对工作区的路径，readCodeSlice 必须 join workspacePath 才能从磁盘回读原文（否则文件不存在→content 恒空）
        const content = await this.readCodeSlice(path.join(this.workspacePath, filePath), startLine, endLine);
        return { filePath, startLine, endLine, content, score: r.score };
      }),
    );
    return filled;
  }

  /** 按行号区间从磁盘回读代码片段（G2）；文件不存在/读取失败返回空串，不阻断检索 */
  private async readCodeSlice(filePath: string, startLine: number, endLine: number): Promise<string> {
    try {
      const text = await fs.readFile(filePath, "utf-8");
      const MAX = 4000;
      if (!startLine && !endLine) return text.slice(0, MAX);
      const lines = text.split("\n");
      const s = Math.max(1, startLine);
      const e = Math.min(lines.length, endLine || lines.length);
      return lines.slice(s - 1, e).join("\n").slice(0, MAX);
    } catch {
      return "";
    }
  }

  /** #12 修复：从磁盘加载历史 mtime 元数据（构造时调用，同步避免异步竞态） */
  private loadIndexMetaSync(): void {
    if (!this.indexMetaFile) return;
    try {
      const raw = readFileSync(this.indexMetaFile, "utf-8");
      const obj = JSON.parse(raw) as Record<string, number>;
      for (const k of Object.keys(obj)) this.indexMeta.set(k, obj[k]);
    } catch {
      // 无元数据文件（首次索引）忽略
    }
  }

  /** #12 修复：将当前 mtime 元数据落盘，使增量索引跨重启生效 */
  private saveIndexMetaSync(): void {
    if (!this.indexMetaFile) return;
    try {
      const obj: Record<string, number> = {};
      for (const [k, v] of this.indexMeta) obj[k] = v;
      writeFileSync(this.indexMetaFile, JSON.stringify(obj), "utf-8");
    } catch {
      // 落盘失败不阻断索引（仅损失增量状态）
    }
  }

  // ============================================================
  // 记忆索引 / 检索（三类长期记忆，§4.7.2）
  // 1) 会话记忆：indexConversation / searchConversation —— 集合名带 sessionId 前缀，按会话隔离，召回"本会话聊过什么"
  // 2) 用户画像：indexUserProfile / searchUserProfile —— 共享集合 user_profile，跨会话召回"用户偏好/习惯"
  // 3) 任务步骤：indexTaskStep / searchTaskSteps —— 共享集合 task_steps，跨会话召回"用户做过什么"
  // 三者写入不同向量集合互不干扰；集合未建立时检索方法直接返回空，不阻断主流程。
  // ============================================================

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
   * #191：删除某会话的向量记忆集合。
   *
   * 会话删除时必须调用：向量库是按 `sessions_<id>` 独立目录存的，不随 SQLite 会话行一起删，
   * 否则会留下孤儿集合 —— 磁盘持续增长，且同名会话 id 复用时召回旧内容。
   *
   * @param sessionId 会话 ID
   */
  async dropSessionCollection(sessionId: string): Promise<void> {
    if (!sessionId) return;
    try {
      await this.cm.drop(`sessions_${sessionId}`);
    } catch {
      /* 集合不存在或磁盘清理失败不阻塞会话删除 */
    }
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
    // 会话集合尚未建立时直接返回空，避免无谓创建。
    // ⚠️ 必须用 cm.exists()（内存 ∨ 磁盘）判定：listNames() 仅反映「本进程已打开的集合」，
    // 服务重启后内存缓存为空，会把磁盘上真实存在的会话集合误判为「未建立」而恒返回空
    // → ContextComposer 的 memoryItems 恒 0 → 右侧上下文行「记忆 0」。
    if (!this.cm.exists(collectionName)) return [];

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
    if (!this.cm.exists("user_profile")) return [];
    try {
      const docs = await this.cm.listAll("user_profile");
      return docs.map((d) => ({
        kind: (d.fields.kind as UserProfileEntry["kind"]) || "preference",
        text: (d.fields.content as string) || "",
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
      throw new Error("用户画像导入格式错误：根节点必须是数组");
    }
    // RES-6：逐条 schema 校验，过滤畸形条目（缺 text / kind 非法会导致 embed(undefined)），
    // 全部无效时明确报错而非静默 no-op 仍返回 success。
    const valid: UserProfileEntry[] = [];
    for (const e of parsed) {
      if (
        e &&
        typeof (e as any).text === "string" &&
        (e as any).text.trim().length > 0 &&
        ["planner_thinking", "interrupt_feedback", "preference"].includes((e as any).kind)
      ) {
        valid.push({
          kind: (e as any).kind,
          text: (e as any).text,
          sessionId: typeof (e as any).sessionId === "string" ? (e as any).sessionId : undefined,
          timestamp: typeof (e as any).timestamp === "number" ? (e as any).timestamp : undefined,
        });
      }
    }
    if (valid.length === 0) {
      throw new Error("用户画像导入失败：未找到任何有效条目（每条需含非空 text 与合法 kind）");
    }
    await this.indexUserProfile(valid);
  }

  /**
   * 清空全部用户画像（问题6/§4.6 记忆重置用）。
   */
  async clearUserProfile(): Promise<void> {
    if (this.cm.exists("user_profile")) {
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
  async searchUserProfile(query: string, topK: number = 3): Promise<UserProfileResult[]> {
    const collectionName = "user_profile";
    // ⚠️ 用 cm.exists()（内存 ∨ 磁盘）替代 listNames()：后者只看本进程已打开的集合，
    // 服务重启后内存为空 → 把磁盘上真实存在的集合误判为「未建立」而恒返回空。
    if (!this.cm.exists(collectionName)) return [];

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

    const texts = entries.map(
      (e) =>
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
  async searchTaskSteps(query: string, topK: number = 3): Promise<TaskStepSearchResult[]> {
    const collectionName = "task_steps";
    // ⚠️ 用 cm.exists()（内存 ∨ 磁盘）替代 listNames()：后者只看本进程已打开的集合，
    // 服务重启后内存为空 → 把磁盘上真实存在的集合误判为「未建立」而恒返回空。
    if (!this.cm.exists(collectionName)) return [];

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
    // #12 修复：清空索引同时清空落盘 mtime 元数据
    this.saveIndexMetaSync();
    const dim = await this.resolveDimension();
    await this.cm.getOrCreate("code", dim);
  }

  /** #77 Phase5：返回各集合名称与真实文档数（用 listAll 长度替代恒为 0 的占位） */
  /** #77 Phase5：返回各集合名称与真实文档数（用 listAll 长度替代恒为 0 的占位） */
  async getStats(): Promise<{ name: string; docCount: number }[]> {
    // #11 修复：用「磁盘 ∪ 内存」集合名枚举，重启后磁盘上真实存在的集合也能被统计到
    const names = await this.cm.listCollectionNames();
    const out: { name: string; docCount: number }[] = [];
    for (const name of names) {
      let docCount = 0;
      try {
        const docs = await this.cm.listAll(name);
        docCount = docs.length;
      } catch {
        docCount = 0;
      }
      out.push({ name, docCount });
    }
    return out;
  }

  /** #77 Phase5：列出全部集合（名称 + 文档数） */
  async listCollections(): Promise<{ name: string; docCount: number }[]> {
    return this.getStats();
  }

  /** #77 Phase5：列出某集合的文档（id + 标量字段 + 文本预览），用于向量库可视化 */
  async listDocuments(
    name: string,
    limit: number = 50,
  ): Promise<Array<{ id: string; fields: Record<string, any>; preview: string }>> {
    if (!this.cm.exists(name)) return [];
    const docs = await this.cm.listAll(name);
    return docs.slice(0, limit).map((d) => {
      const fields = (d.fields as Record<string, any>) || {};
      const raw =
        fields.content || fields.text || fields.summary || fields.filePath || fields.question || "";
      const preview = typeof raw === "string" ? raw.slice(0, 200) : String(raw).slice(0, 200);
      return { id: d.id, fields, preview };
    });
  }

  /**
   * 递归扫描目录，返回可索引文件的绝对路径列表。
   *
   * @param dir 扫描根目录
   * @returns 命中可索引扩展名、且未被排除规则/.gitignore 忽略的文件路径
   */
  private async scanFiles(dir: string): Promise<string[]> {
    const results: string[] = [];
    const gitignorePatterns = await this.loadGitignore(dir);

    /**
     * 递归遍历目录收集可索引文件：跳过点文件 / node_modules / 机器产物目录 / .gitignore 命中项。
     * @param currentDir 当前遍历目录
     */
    async function walk(currentDir: string) {
      const entries = await fs.readdir(currentDir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(currentDir, entry.name);
        const relative = path.relative(dir, fullPath);

        if (relative.startsWith(".") || relative.includes("node_modules")) continue;
        // #158：机器产物目录一律不索引——release-*/win-unpacked/dist/build/out/target 等
        // 由构建工具生成、海量且每次构建都变，索引它们既无检索价值又白耗 embedding 费用。
        if (entry.isDirectory() && isMachineOutputDir(entry.name)) continue;
        // 命中任一 .gitignore 规则则跳过该路径（含其子目录，递归时已不再进入）
        if (gitignorePatterns.some((p) => p.test(relative))) continue;

        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile() && isIndexableFile(entry.name) && !isMachineOutputFile(entry.name)) {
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
      return (
        content
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith("#"))
          // 把 gitignore 通配符转成正则：* → .*，? → .（最简转换，非完整 gitignore 语义）
          .map((p) => new RegExp("^" + p.replace(/\*/g, ".*").replace(/\?/g, ".") + ""))
      );
    } catch {
      return [];
    }
  }
}
