/**
 * EmbeddingProvider - 文本向量化接口
 *
 * 将文本转换为固定维度的浮点向量，
 * 语义相近的文本，向量距离近。
 */

export interface EmbeddingProvider {
  /** 将一批文本向量化，返回与输入等长的向量数组 */
  embed(texts: string[]): Promise<number[][]>;
  /** 向量固定维度（如 1536 / 2048） */
  readonly dimension: number;
  /** 使用的 embedding 模型名 */
  readonly model: string;
}

interface ProviderEndpoint {
  /** API 路径，如 /embeddings */
  path: string;
  /** 该提供商的默认模型 */
  defaultModel: string;
  /** 该提供商的向量维度 */
  dimension: number;
  /** 维度参数的字段名（部分提供商需显式传维度） */
  paramName: string;
}

/** 各厂商的专属 endpoint 配置（目前仅智谱支持显式维度参数） */
const PROVIDER_ENDPOINTS: Record<string, ProviderEndpoint> = {
  zhipu: {
    path: "/embeddings",
    defaultModel: "embedding-3",
    dimension: 2048,
    paramName: "dimensions",
  },
};

/**
 * 兼容 OpenAI embeddings API 的向量化提供者。
 *
 * 通过 providerName 区分厂商：匹配到专属 endpoint（如智谱）时使用其路径与维度参数，
 * 否则回退到标准 /v1/embeddings 与 1536 维。
 */
export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  /** 向量维度 */
  readonly dimension: number;
  /** 使用的模型名 */
  readonly model: string;

  /** API 基址（已去除尾部斜杠） */
  private baseURL: string;
  /** API 密钥 */
  private apiKey: string;
  /** 厂商名（用于匹配专属 endpoint） */
  private providerName: string;
  /** 命中厂商时的 endpoint 配置，否则为 null */
  private endpoint: ProviderEndpoint | null;

  /**
   * @param baseURL API 基址
   * @param apiKey API 密钥
   * @param model 模型名，缺省按厂商取默认值
   * @param providerName 厂商名（如 zhipu）
   * @param dimension 显式向量维度；传入时覆盖厂商默认（custom/本地模型必需）
   */
  constructor(
    baseURL: string,
    apiKey: string,
    model?: string,
    providerName?: string,
    dimension?: number,
  ) {
    this.baseURL = baseURL.replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.providerName = providerName || "";

    // 命中厂商专属 endpoint 时使用其维度/路径；否则回退 OpenAI 默认
    this.endpoint = PROVIDER_ENDPOINTS[this.providerName] || null;
    if (this.endpoint) {
      this.model = model || this.endpoint.defaultModel;
      this.dimension = dimension ?? this.endpoint.dimension;
    } else {
      this.model = model || "text-embedding-3-small";
      this.dimension = dimension ?? 1536;
    }
  }

  /**
   * 调用远程 Embedding API 将文本批量向量化。
   *
   * @param texts 待向量化文本列表
   * @returns 与输入顺序一致的向量数组
   * @throws API 返回非 2xx 时抛出错误
   */
  async embed(texts: string[]): Promise<number[][]> {
    let url: string;
    let body: Record<string, unknown>;

    if (this.endpoint) {
      // 厂商专属路径，并显式传入维度参数
      url = `${this.baseURL}${this.endpoint.path}`;
      body = {
        model: this.model,
        input: texts,
        [this.endpoint.paramName]: this.endpoint.dimension,
      };
    } else {
      url = `${this.baseURL}/v1/embeddings`;
      body = { model: this.model, input: texts };
    }

    // 纯远程调用：当前实现无本地模型回退，网络/鉴权失败会直接抛错交由上层处理
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const resBody = await res.text().catch(() => "");
      throw new Error(`Embedding API error ${res.status}: ${resBody.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      data: { embedding: number[] }[];
    };

    const vectors = data.data.map((item) => item.embedding);
    // 维度断言：配置维度必须与返回向量长度一致，否则建集合维度与查询向量不匹配会抛错（G1 兜底引导）
    const firstVec = vectors[0];
    if (this.dimension && firstVec && firstVec.length && firstVec.length !== this.dimension) {
      throw new Error(
        `Embedding 维度不匹配：配置/provider 维度为 ${this.dimension}，但「${this.model}」返回向量维度为 ${firstVec.length}。请在校正语义检索设置中的维度（dimension）。`,
      );
    }
    return vectors;
  }
}

/**
 * Ollama 本地向量化提供者。
 *
 * 调用 Ollama 的 /api/embed 接口（批量），请求体 { model, input }，
 * 响应体 { embeddings: number[][] }（兼容旧版单条 { embedding: number[] }）。
 * Ollama 不在响应中返回维度，故维度必须由配置显式传入（dimension 参数）；
 * 若未传则在首次 embed 时按返回向量长度自动探测并缓存。
 */
export class OllamaEmbeddingProvider implements EmbeddingProvider {
  private _dimension: number;
  /** 使用的模型名 */
  readonly model: string;
  /** API 基址（已去除尾部斜杠） */
  private baseURL: string;
  /** 可选 API 密钥（Ollama 通常无需） */
  private apiKey?: string;

/**
 * 构造 Embedding Provider（OpenAI / Ollama 兼容）。
 * @param baseURL API 基址（自动去除尾部斜杠）
 * @param model 嵌入模型名
 * @param apiKey 可选 API 密钥（Ollama 通常无需）
 * @param dimension 可选向量维度；0 表示待首次 embed 探测回填
 */
  constructor(baseURL: string, model: string, apiKey?: string, dimension?: number) {
    this.baseURL = baseURL.replace(/\/+$/, "");
    this.model = model;
    this.apiKey = apiKey;
    this._dimension = dimension ?? 0; // 0 表示待首次 embed 探测
  }

  /** 向量维度（首次 embed 后由返回向量长度确定） */
  get dimension(): number {
    return this._dimension;
  }

  async embed(texts: string[]): Promise<number[][]> {
    const url = `${this.baseURL}/api/embed`;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) headers["Authorization"] = `Bearer ${this.apiKey}`;

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: this.model, input: texts }),
    });

    if (!res.ok) {
      const resBody = await res.text().catch(() => "");
      throw new Error(`Ollama Embedding API error ${res.status}: ${resBody.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      embeddings?: number[][];
      embedding?: number[];
    };

    let vectors: number[][];
    if (Array.isArray(data.embeddings)) {
      vectors = data.embeddings;
    } else if (Array.isArray(data.embedding)) {
      vectors = [data.embedding];
    } else {
      throw new Error("Ollama Embedding API 返回格式异常：缺少 embeddings/embedding 字段");
    }

    // 首次调用探测维度（配置未显式给定时）
    const firstVec = vectors[0];
    if (this._dimension === 0 && firstVec && firstVec.length) {
      this._dimension = firstVec.length;
    }

    return vectors;
  }
}
