/**
 * PluginRegistration 类型。
 *
 * 由 code-style-ts 从 `types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */
import type { Plugin } from "./plugin";

export interface PluginRegistration {
  /** 插件 id（manifest.name@manifest.version） */
  id: string;
  /** 插件实例 */
  plugin: Plugin;
  /** 是否启用（禁用后跳过其贡献） */
  enabled: boolean;
  /** 加载时间 */
  loadedAt: Date;
}
