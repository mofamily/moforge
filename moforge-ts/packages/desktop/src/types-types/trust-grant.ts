/**
 * TrustGrant 类型。
 *
 * 由 code-style-ts 从 `types.ts` 提取（逻辑与类型分离）。
 */

export interface TrustGrant {
  /** 授权项唯一标识 */
  id: string;
  /** 工具名称 */
  toolName: string;
  /** 风险分级（safe / risky / dangerous 等） */
  riskClass: string;
  /** 授权时间（ISO 字符串） */
  grantedAt: string;
  /** 过期时间（ISO 字符串；null 表示不过期） */
  expiresAt: string | null;
}