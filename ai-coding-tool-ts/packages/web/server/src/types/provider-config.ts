/**
 * ProviderConfig 类型。
 *
 * 由 code-style-ts 从 `types/index.ts` 拆分（每 interface 一文件）。
 */

export interface ProviderConfig {
  /** Provider 标识（如 deepseek / qwen） */
  id: string;
  /** 显示名 */
  name: string;
  /** API 基地址 */
  baseURL: string;
  /** API Key（敏感，持久化时需注意） */
  apiKey: string;
  /** 模型名 */
  model: string;
  /** 补充说明（可选） */
  description?: string;
}