/**
 * ProviderConfig 类型。
 *
 * 由 code-style-ts 从 `config.ts` 提取（逻辑与类型分离）。
 */
import { api } from "../client";

export interface ProviderConfig {
  /** 提供商唯一标识，用于区分不同条目 */
  id: string;
  /** 展示名称，如 "OpenAI" */
  name: string;
  /** 服务基址，如 https://api.openai.com/v1 */
  baseURL: string;
  /** 访问密钥 */
  apiKey: string;
  /** 默认使用的模型名 */
  model: string;
  /** 可选的描述说明 */
  description?: string;
}