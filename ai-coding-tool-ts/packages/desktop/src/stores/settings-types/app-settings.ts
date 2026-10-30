/**
 * AppSettings 类型。
 *
 * 由 code-style-ts 从 `settings.ts` 提取（逻辑与类型分离）。
 */
import type { ProviderConfig } from "./provider-config";

export interface AppSettings {
  activeProvider: string;
  providers: ProviderConfig[];
  theme: "dark" | "light";
  fontSize: number;
  maxTurns: number;
  toolTimeout: number;
}