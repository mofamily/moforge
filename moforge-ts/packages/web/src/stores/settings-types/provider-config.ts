/**
 * ProviderConfig 类型。
 *
 * 由 code-style-ts 从 `settings.ts` 提取（逻辑与类型分离）。
 */
import type { ModelOption } from "./model-option";

export interface ProviderConfig {
  /** 提供商唯一标识 */
  id: string;
  /** 展示名称 */
  name: string;
  /** 服务基址 */
  baseURL: string;
  /** 访问密钥 */
  apiKey: string;
  /** 是否已配置真实密钥（服务端按磁盘真实密钥是否脱敏判定，前端据此诚实显示「已配置/待配置」） */
  keyConfigured?: boolean;
  /** 默认模型 */
  model: string;
  /** 可选描述 */
  description?: string;
  /**
   * 该厂商下的模型列表（缓存）。
   * 选完厂商后由前端实时从后端 /api/config/models 拉取并写入此处，
   * 实现「厂商 → 模型」二级结构（每厂商独立缓存，不再用全局单例）。
   */
  models?: ModelOption[];
  /**
   * 上下文窗口手动覆盖（token）。填写后优先级最高，覆盖档位/目录/运行期获取值。
   * 用于目录或 provider 返回的窗口不准时人工校正。
   */
  contextWindowOverride?: number;
  /**
   * 选中的上下文窗口档位下标（指向 modelCatalog 中该模型的 contextTiers 数组）。
   * 仅当模型支持多档窗口（如 Claude 200k/1M）时有效；缺省取第 0 档。
   */
  contextWindowTier?: number;
}