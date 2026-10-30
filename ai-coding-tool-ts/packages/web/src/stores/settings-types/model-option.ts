/**
 * ModelOption 类型。
 *
 * 由 code-style-ts 从 `settings.ts` 提取（逻辑与类型分离）。
 */

export interface ModelOption {
  /** 模型标识，发给后端使用的真实 id（如 deepseek-chat） */
  id: string;
  /** 展示名称 */
  name: string;
  /** 是否视觉多模态模型 */
  isVision?: boolean;
}