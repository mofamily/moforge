/**
 * LLM 请求元数据（能力 B 轨迹「请求」节点友好展示，Q6b 修复）。
 *
 * 仅描述「本次下发给模型的 HTTP 请求」的结构信息，不发真实网络调用。
 * 凭据在 headers 中已掩码（如 `Authorization: Bearer ***`），不会泄露真实密钥。
 */
export interface LLMRequestMeta {
  /** HTTP 方法，LLM 调用恒为 POST */
  method: string;
  /** 完整请求 URL（端点，如 https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions） */
  url: string;
  /** 请求头（脱敏：Authorization / x-api-key 等凭据仅保留掩码） */
  headers?: Record<string, string>;
  /** 请求体预览（JSON，已脱敏并截断），即实际下发给模型的参数（model / messages / tools ...） */
  bodyPreview?: string;
}
