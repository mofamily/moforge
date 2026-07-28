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
   */
  constructor(baseURL: string, apiKey: string, model?: string, providerName?: string) {
    this.baseURL = baseURL.replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.providerName = providerName || "";

    // 命中厂商专属 endpoint 时使用其维度/路径；否则回退 OpenAI 默认
    this.endpoint = PROVIDER_ENDPOINTS[this.providerName] || null;
    if (this.endpoint) {
      this.model = model || this.endpoint.defaultModel;
      this.dimension = this.endpoint.dimension;
    } else {
      this.model = model || "text-embedding-3-small";
      this.dimension = 1536;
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

    return data.data.map((item) => item.embedding);
  }
}
