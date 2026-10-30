/**
 * AppConfig 类型。
 *
 * 由 code-style-ts 从 `types/index.ts` 拆分（每 interface 一文件）。
 */
import type { ProviderConfig } from "./provider-config";


export interface AppConfig {
  /** 可用 Provider 列表 */
  providers: ProviderConfig[];
  /** 当前激活的 Provider id */
  activeProvider: string;
  /** Agent 最大轮次 */
  maxTurns: number;
  /** 工具执行超时（秒） */
  toolTimeout: number;
  /** 界面字体大小 */
  fontSize: number;
  /** 主题 */
  theme: "dark" | "light";
}