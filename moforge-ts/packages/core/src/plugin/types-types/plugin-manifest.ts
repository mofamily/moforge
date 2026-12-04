/**
 * PluginManifest 类型。
 *
 * 由 code-style-ts 从 `types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface PluginManifest {
  /** 插件唯一名称 */
  name: string;
  /** 语义化版本号 */
  version: string;
  /** 插件描述 */
  description: string;
  /** 作者（可选） */
  author?: string;
  /** 入口文件相对路径 */
  main: string;
}

