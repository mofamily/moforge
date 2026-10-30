/**
 * CollectionManager - zvec Collection 生命周期管理
 *
 * 封装 @zvec/zvec 的原生 API:
 * - 创建/打开 Collection
 * - 插入文档
 * - 向量查询
 * - 删除和优化
 */

import {
  ZVecCreateAndOpen,
  ZVecOpen,
  ZVecCollectionSchema,
  ZVecDataType,
  ZVecMetricType,
  ZVecIndexType,
} from "@zvec/zvec";
import * as path from "path";
import { promises as fs, existsSync } from "fs";

interface CollectionDoc {
  /** 文档唯一 ID */
  id: string;
  /** 命名向量集合，如 { embedding: number[] } */
  vectors: Record<string, number[]>;
  /** 附加标量字段（filePath/startLine/timestamp 等） */
  fields?: Record<string, string | number>;
}

interface FieldDef {
  /** 字段名 */
  name: string;
  /** 字段数据类型（ZVecDataType 枚举值） */
  dataType: number;
}

/** 代码集合的标量字段定义（文件路径 + 行号范围） */
const CODE_FIELDS: FieldDef[] = [
  { name: "filePath", dataType: ZVecDataType.STRING },
  { name: "startLine", dataType: ZVecDataType.INT32 },
  { name: "endLine", dataType: ZVecDataType.INT32 },
];

/** 会话集合的标量字段定义（会话/轮次/角色/时间/内容） */
const SESSION_FIELDS: FieldDef[] = [
  { name: "sessionId", dataType: ZVecDataType.STRING },
  { name: "turnId", dataType: ZVecDataType.INT32 },
  { name: "role", dataType: ZVecDataType.STRING },
  { name: "timestamp", dataType: ZVecDataType.INT64 },
  { name: "content", dataType: ZVecDataType.STRING },
];

/**
 * 跨会话「用户画像」集合的标量字段（§4.7.2 ②，越用越理解用户）。
 * kind 区分画像来源：planner_thinking(G1 规划推理) / interrupt_feedback(用户拒绝·选择·补充) / preference(显式偏好)。
 */
const USER_PROFILE_FIELDS: FieldDef[] = [
  { name: "kind", dataType: ZVecDataType.STRING },
  { name: "sessionId", dataType: ZVecDataType.STRING },
  { name: "timestamp", dataType: ZVecDataType.INT64 },
  { name: "content", dataType: ZVecDataType.STRING },
];

/**
 * 「任务步骤」集合的标量字段（§4.7.2 ①，双写 + 过往任务召回）。
 * 步骤完成/落库时把标题+描述+预期派生嵌入，供后续会话 executePlan 召回「用户做过什么」。
 */
const TASK_STEP_FIELDS: FieldDef[] = [
  { name: "planId", dataType: ZVecDataType.STRING },
  { name: "stepId", dataType: ZVecDataType.STRING },
  { name: "sessionId", dataType: ZVecDataType.STRING },
  { name: "status", dataType: ZVecDataType.STRING },
  { name: "content", dataType: ZVecDataType.STRING },
];

export { CODE_FIELDS, SESSION_FIELDS, USER_PROFILE_FIELDS, TASK_STEP_FIELDS };

/**
 * 向量集合生命周期管理器 — 封装 @zvec/zvec 的原生 Collection 操作。
 *
 * 负责集合的创建/打开、文档插入、相似度查询、优化与删除，
 * 并以内存 Map 缓存已打开的集合句柄。
 */
export class CollectionManager {
  /** 集合持久化根目录 */
  private basePath: string;
  /** 已打开的集合句柄缓存：name → collection */
  private collections: Map<string, any> = new Map();

/**
 * 构造集合管理器。
 * @param basePath 向量集合持久化根目录（按集合名建子目录）
 */
  constructor(basePath: string) {
    this.basePath = basePath;
  }

  /** 拼接集合在磁盘上的存储路径 */
  private getPath(name: string): string {
    return path.join(this.basePath, name);
  }

  /**
   * 获取已打开的集合，或按 schema 创建并打开。
   *
   * @param name 集合名
   * @param dimension 向量维度（需与 embeddingProvider 一致）
   * @param metricType 距离度量，默认 COSINE
   * @param fields 标量字段定义，代码集合默认 CODE_FIELDS
   * @returns 集合句柄
   */
  async getOrCreate(
    name: string,
    dimension: number,
    metricType: number = ZVecMetricType.COSINE,
    fields: FieldDef[] = CODE_FIELDS,
  ): Promise<any> {
    if (this.collections.has(name)) {
      return this.collections.get(name);
    }

    const dirPath = this.getPath(name);

    // ⚠️ 以磁盘为唯一真相源：集合「是否已存在」看磁盘目录，而非内存缓存
    // （内存缓存在服务重启后即清空，不能作为存在性依据）。
    // 磁盘已存在 → 用 ZVecOpen 打开并保留历史向量；仅当磁盘不存在时才 ZVecCreateAndOpen 新建。
    // 若一律用 ZVecCreateAndOpen，则在「已存在集合」上的语义（抛 ZVEC_ALREADY_EXISTS / 清空重建）
    // 都会导致重启后记忆归零 —— 这正是「记忆 0」的深层根因。ZVecOpen 与磁盘状态无关、恒成立。
    let collection: any;
    if (existsSync(dirPath)) {
      collection = ZVecOpen(dirPath);
    } else {
      await fs.mkdir(path.dirname(dirPath), { recursive: true });
      const fieldSchemas = fields.map((f) => ({
        name: f.name,
        dataType: f.dataType,
      }));

      const schema = new ZVecCollectionSchema({
        name,
        vectors: {
          name: "embedding" as any,
          dataType: ZVecDataType.VECTOR_FP32,
          dimension,
          indexParams: {
            metricType: metricType as any,
            indexType: ZVecIndexType.HNSW as any,
          } as any,
        } as any,
        fields: fieldSchemas as any,
      });

      collection = ZVecCreateAndOpen(dirPath, schema);
    }

    this.collections.set(name, collection);
    return collection;
  }

  /**
   * 向集合批量插入文档。
   *
   * @param name 集合名（需已 getOrCreate）
   * @param docs 待插入文档
   * @throws 集合不存在时抛出错误
   */
  async insert(name: string, docs: CollectionDoc[]): Promise<void> {
    const collection = this.collections.get(name);
    if (!collection) {
      throw new Error(`Collection "${name}" not found`);
    }

    for (const doc of docs) {
      collection.insertSync([
        {
          id: doc.id,
          vectors: doc.vectors,
          fields: doc.fields || {},
        },
      ]);
    }
  }

  /**
   * 在集合内做向量相似度查询（Cosine top-K）。
   *
   * @param name 集合名
   * @param vector 查询向量
   * @param topk 返回的最大结果数
   * @returns 命中文档（含 id/score/vectors/fields）
   * @throws 集合不存在时抛出错误
   */
  async query(
    name: string,
    vector: number[],
    topk: number,
  ): Promise<
    Array<{
      id: string;
      score: number;
      vectors: Record<string, number[]>;
      fields: Record<string, any>;
    }>
  > {
    const collection = this.collections.get(name);
    if (!collection) {
      throw new Error(`Collection "${name}" not found`);
    }

    // 在 "embedding" 字段上做向量检索
    const results = collection.querySync({
      fieldName: "embedding",
      vector,
      topk,
    });

    return results.map((r: any) => ({
      id: r.id,
      score: r.score,
      vectors: r.vectors,
      fields: r.fields || {},
    }));
  }

  /** 触发集合优化（重建索引/压缩），提升后续查询性能 */
  async optimize(name: string): Promise<void> {
    const collection = this.collections.get(name);
    if (collection) {
      collection.optimize();
    }
  }

  /**
   * 删除集合：移除缓存句柄并递归删除磁盘目录。
   *
   * @param name 集合名
   */
  async drop(name: string): Promise<void> {
    const dirPath = this.getPath(name);
    this.collections.delete(name);
    await fs.rm(dirPath, { recursive: true, force: true });
  }

  /** 获取缓存中的集合句柄，未打开时返回 null */
  getCollection(name: string): any | null {
    return this.collections.get(name) || null;
  }

  /** 返回当前已打开的集合名称列表 */
  listNames(): string[] {
    return Array.from(this.collections.keys());
  }

  /**
   * 判断集合是否「已存在」：内存已打开 **或** 磁盘目录已存在。
   *
   * 与 listNames() 的关键区别：listNames() 只反映「本进程已打开的集合」，
   * 服务重启后内存缓存为空，会让 RAG 检索把磁盘上真实存在的集合误判为「未建立」
   * 而恒返回空 —— 这正是「右侧上下文行 记忆 恒 0」的根因之一。
   * 因此存在性判定必须以磁盘为准，内存仅作快速路径。
   *
   * @param name 集合名
   * @returns 集合是否存在
   */
  exists(name: string): boolean {
    if (this.collections.has(name)) return true;
    try {
      return existsSync(this.getPath(name));
    } catch {
      return false;
    }
  }

  /**
   * 列出集合中全部文档（不带向量相似度过滤，用于记忆面板展示）。
   * 若集合未创建则返回空数组。best-effort，不抛错。
   */
  /** #11 修复：列举磁盘上真实存在的集合目录名（重启后仍可见，作为存在性真相源） */
  async listDiskNames(): Promise<string[]> {
    try {
      const entries = await fs.readdir(this.basePath, { withFileTypes: true });
      return entries.filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
  }

  /** #11 修复：集合名 = 磁盘目录 ∪ 内存缓存，供 getStats/listCollections 枚举全部（含重启后磁盘集合） */
  async listCollectionNames(): Promise<string[]> {
    const disk = await this.listDiskNames();
    const all = new Set<string>([...disk, ...this.collections.keys()]);
    return Array.from(all);
  }

  /** #12 修复：按 id 前缀删除集合内文档（重新索引某文件前先清旧块，避免重复插入累积） */
  async deleteByPrefix(name: string, prefix: string): Promise<void> {
    const collection = this.collections.get(name);
    if (!collection) return;
    try {
      const ids: string[] = [];
      if (typeof collection.listSync === "function") {
        const docs = collection.listSync();
        for (const d of docs) {
          if (typeof d.id === "string" && d.id.startsWith(prefix)) ids.push(d.id);
        }
      }
      if (ids.length === 0) return;
      if (typeof collection.deleteSync === "function") {
        collection.deleteSync(ids);
      } else if (typeof collection.delete === "function") {
        await collection.delete(ids);
      }
    } catch {
      // 删除 API 不可用时静默跳过（不阻断索引；最坏仅损失去重能力）
    }
  }

  async listAll(name: string): Promise<Array<{ id: string; fields: Record<string, any> }>> {
    let collection = this.collections.get(name);
    // #11 修复：内存未加载时尝试从磁盘打开（磁盘为真相源），避免「磁盘有集合但 listAll 恒返回 []」
    if (!collection) {
      try {
        if (existsSync(this.getPath(name))) {
          collection = ZVecOpen(this.getPath(name));
          this.collections.set(name, collection);
        }
      } catch {
        // 打开失败视为无集合
      }
    }
    if (!collection) return [];
    try {
      // dbscan 集合可用 listSync 列出全部；若该 API 不存在则用零向量 query 兜底
      if (typeof collection.listSync === "function") {
        const docs = collection.listSync();
        return docs.map((d: any) => ({ id: d.id, fields: d.fields || {} }));
      }
      // 兜底：零向量 query（返回前 topk 个，按 id 排序）
      const dim = collection.dimension || 1024;
      const zeroVec = new Array(dim).fill(0);
      const results = collection.querySync({ fieldName: "embedding", vector: zeroVec, topk: 1000 });
      return results.map((r: any) => ({ id: r.id, fields: r.fields || {} }));
    } catch {
      return [];
    }
  }
}
