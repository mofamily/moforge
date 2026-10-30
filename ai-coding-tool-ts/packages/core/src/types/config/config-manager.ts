/**
 * Config manager。
 *
 * 导出符号：ConfigManager。
 */
import type { AppConfig } from "./app-config";

/**
 * 配置管理器：加载 / 保存 / 读写配置项。
 */
export interface ConfigManager {
  load(): AppConfig;
  save(config: Partial<AppConfig>): void;
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}
