/**
 * EmbeddingProvider - 文本向量化接口
 *
 * 将文本转换为固定维度的浮点向量，
 * 语义相近的文本，向量距离近。
 */

export interface EmbeddingProvider {
  /** 将一批文本转换为向量 */
  embed(texts: string[]): Promise<number[][]>;

  /** 向量维度 */
  readonly dimension: number;

  /** 模型名称 */
  readonly model: string;
}

/**
 * OpenAI 兼容的 Embedding 实现
 *
 * 兼容 OpenAI / DeepSeek / 通义千问 等提供 /v1/embeddings 端点的 API。
 * 复用现有 LLM 的 baseURL 和 apiKey。
 */
export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly dimension: number;
  readonly model: string;

  private baseURL: string;
  private apiKey: string;

  constructor(
    baseURL: string,
    apiKey: string,
    model: string = "text-embedding-3-small",
    dimension: number = 1536,
  ) {
    this.baseURL = baseURL.replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.model = model;
    this.dimension = dimension;
  }

  async embed(texts: string[]): Promise<number[][]> {
    const url = `${this.baseURL}/v1/embeddings`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        input: texts,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Embedding API error ${res.status}: ${body.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      data: { embedding: number[] }[];
    };

    return data.data.map((item) => item.embedding);
  }
}
