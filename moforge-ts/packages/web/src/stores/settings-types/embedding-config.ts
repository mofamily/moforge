/**
 * EmbeddingConfig 类型。
 *
 * 由 code-style-ts 从 `settings.ts` 提取（逻辑与类型分离）。
 */

export interface EmbeddingConfig {
  /** 是否启用独立语义检索 Embedding（关闭则走对话 provider 派生或关键词兜底） */
  enabled: boolean;
  /** Embedding 提供商标识（openai / zhipu / custom 等） */
  provider: string;
  /** Embedding 模型名（如 text-embedding-3-small / embedding-3） */
  model: string;
  /** Embedding 服务根地址（不含末尾 /v1，如 https://api.openai.com） */
  baseURL: string;
  /** 访问密钥（OpenAI 兼容 Bearer） */
  apiKey: string;
  /** 是否已配置真实密钥（服务端按磁盘真实密钥是否脱敏判定，前端据此诚实显示「已配置/待配置」） */
  keyConfigured?: boolean;
  /** 向量维度（OpenAI 默认 1536；智谱 embedding-3 为 2048） */
  dimension: number;
}