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
  ZVecCollectionSchema,
  ZVecDataType,
  ZVecMetricType,
  ZVecIndexType,
} from "@zvec/zvec";
import * as path from "path";
import { promises as fs } from "fs";

interface CollectionDoc {
  id: string;
  vectors: Record<string, number[]>;
  fields?: Record<string, string | number>;
}

interface FieldDef {
  name: string;
  dataType: number;
}

const CODE_FIELDS: FieldDef[] = [
  { name: "filePath", dataType: ZVecDataType.STRING },
  { name: "startLine", dataType: ZVecDataType.INT32 },
  { name: "endLine", dataType: ZVecDataType.INT32 },
];

const SESSION_FIELDS: FieldDef[] = [
  { name: "sessionId", dataType: ZVecDataType.STRING },
  { name: "turnId", dataType: ZVecDataType.INT32 },
  { name: "role", dataType: ZVecDataType.STRING },
  { name: "timestamp", dataType: ZVecDataType.INT64 },
  { name: "content", dataType: ZVecDataType.STRING },
];

export { CODE_FIELDS, SESSION_FIELDS };

export class CollectionManager {
  private basePath: string;
  private collections: Map<string, any> = new Map();

  constructor(basePath: string) {
    this.basePath = basePath;
  }

  private getPath(name: string): string {
    return path.join(this.basePath, name);
  }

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

    const collection = ZVecCreateAndOpen(dirPath, schema);
    this.collections.set(name, collection);
    return collection;
  }

  async insert(name: string, docs: CollectionDoc[]): Promise<void> {
    const collection = this.collections.get(name);
    if (!collection) {
      throw new Error(`Collection "${name}" not found`);
    }

    for (const doc of docs) {
      collection.insertSync([{
        id: doc.id,
        vectors: doc.vectors,
        fields: doc.fields || {},
      }]);
    }
  }

  async query(
    name: string,
    vector: number[],
    topk: number,
  ): Promise<Array<{ id: string; score: number; vectors: Record<string, number[]>; fields: Record<string, any> }>> {
    const collection = this.collections.get(name);
    if (!collection) {
      throw new Error(`Collection "${name}" not found`);
    }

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

  async optimize(name: string): Promise<void> {
    const collection = this.collections.get(name);
    if (collection) {
      collection.optimize();
    }
  }

  async drop(name: string): Promise<void> {
    const dirPath = this.getPath(name);
    this.collections.delete(name);
    await fs.rm(dirPath, { recursive: true, force: true });
  }

  getCollection(name: string): any | null {
    return this.collections.get(name) || null;
  }

  listNames(): string[] {
    return Array.from(this.collections.keys());
  }
}
