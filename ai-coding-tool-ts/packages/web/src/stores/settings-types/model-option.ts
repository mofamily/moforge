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
  /** 上下文窗口（token）：墨桥等接入方写入的目录声明值；官方/接口元数据优先 */
  contextWindow?: number;
  /** 思考强度档位（reasoning_effort 候选，如 low/high）：模型声明了才显示选择器 */
  reasoningEfforts?: string[];
}