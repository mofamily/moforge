/**
 * 应用配置相关类型统一出口（AppConfig / ConfigManager）。
 *
 * 本桶保持原 `../types/config` 导出路径不变，调用方零改动；
 * 历史别名 `Config` 经由 `export { AppConfig as Config }` 继续提供。
 */
export * from "./app-config";
export * from "./config-manager";
export { AppConfig as Config } from "./app-config";
