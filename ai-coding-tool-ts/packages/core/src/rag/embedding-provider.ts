/**
 * EmbeddingProvider - 文本向量化接口
 *
 * 将文本转换为固定维度的浮点向量，
 * 语义相近的文本，向量距离近。
 */

export interface EmbeddingProvider {
  embed(texts: string[]): Promise<number[][]>;
  readonly dimension: number;
  readonly model: string;
}

interface ProviderEndpoint {
  path: string;
  defaultModel: string;
  dimension: number;
  paramName: string;
}

const PROVIDER_ENDPOINTS: Record<string, ProviderEndpoint> = {
  zhipu: {
    path: '/embeddings',
    defaultModel: 'embedding-3',
    dimension: 2048,
    paramName: 'dimensions',
  },
};

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly dimension: number;
  readonly model: string;

  private baseURL: string;
  private apiKey: string;
  private providerName: string;
  private endpoint: ProviderEndpoint | null;

  constructor(
    baseURL: string,
    apiKey: string,
    model?: string,
    providerName?: string,
  ) {
    this.baseURL = baseURL.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.providerName = providerName || '';

    this.endpoint = PROVIDER_ENDPOINTS[this.providerName] || null;
    if (this.endpoint) {
      this.model = model || this.endpoint.defaultModel;
      this.dimension = this.endpoint.dimension;
    } else {
      this.model = model || 'text-embedding-3-small';
      this.dimension = 1536;
    }
  }

  async embed(texts: string[]): Promise<number[][]> {
    let url: string;
    let body: Record<string, unknown>;

    if (this.endpoint) {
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

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const resBody = await res.text().catch(() => '');
      throw new Error(`Embedding API error ${res.status}: ${resBody.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      data: { embedding: number[] }[];
    };

    return data.data.map((item) => item.embedding);
  }
}

